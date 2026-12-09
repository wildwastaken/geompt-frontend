"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import io, { Socket } from "socket.io-client";
import { API_URL } from "@/lib/config";
import type { Measurement, Side } from "@/lib/types";

const FRAME_INTERVAL_MS = 1000 / 30; // never send frames faster than 30 fps
const REPLY_TIMEOUT_MS = 1000; // watchdog: stop waiting for a frame's reply after this long
const LATE_REPLY_QUIET_MS = 250; // after a timeout: replies must have stopped for this long before sending resumes
const MEASUREMENT_TIMEOUT_MS = 45 * 1000; // safety net for a measurement the server never answers
const CAPTURED_MESSAGE_MS = 4000; // how long "Captured 152°" stays on screen

// The measurement button's cycle. "complete" and "failed" also carry what is
// shown under the button.
type MeasurementState =
  | { status: "idle" }
  | { status: "in_progress" }
  | { status: "complete"; value: number } // captured angle, in degrees
  | { status: "failed"; message: string }; // reason, written for the patient

interface LiveVideoFrameProps {
  streaming: boolean;
  width: number;
  height: number;
  processingType: string;
  includeButton?: boolean;
  workoutName?: string; // Add workoutName as an optional prop
  side?: Side; // which side of the body to measure
  onMeasurementSaved?: (measurement: Measurement) => void; // called once the snapshot and clip are stored
}

export default function LiveVideoFrame({
  streaming,
  width,
  height,
  processingType,
  includeButton = false,
  workoutName, // for sending data to DB & associating with workoutName
  side = "right",
  onMeasurementSaved,
}: LiveVideoFrameProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const router = useRouter(); // For redirecting

  const [userId, setUserId] = useState<string | null>(null);
  const [measurementState, setMeasurementState] = useState<MeasurementState>({
    status: "idle",
  });
  const [flashAnimation, setFlashAnimation] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const isConnectedRef = useRef(false);

  // Backpressure bookkeeping for the frame loop. Refs, not state: they change
  // with every frame and nothing on screen depends on them, so updating them
  // must not re-render.
  const frameInFlightRef = useRef(false); // a frame was sent and its reply has not arrived yet
  const lastCaptureAtRef = useRef(0); // when the last frame was captured (performance.now())
  const lastReplyAtRef = useRef(0); // when the last reply arrived
  const recoveringRef = useRef(false); // the watchdog gave up on a frame; its reply may still arrive late

  // The socket handlers are registered once per connection, but these props
  // can change while it is open. The handlers read the latest values from here.
  const latestProps = useRef({ processingType, side, onMeasurementSaved });
  useEffect(() => {
    latestProps.current = { processingType, side, onMeasurementSaved };
  });

  useEffect(() => {
    // Check for userId in localStorage
    const storedUserId = localStorage.getItem("userId");

    if (!storedUserId) {
      // Redirect if userId is missing
      router.push("/");
      return;
    }

    setUserId(storedUserId);

    if (!streaming) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      return;
    }

    let stream: MediaStream;
    let cancelled = false; // set by the cleanup at the bottom of this effect

    const startVideoStream = async () => {
      try {
        const constraints = {
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
        };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          // The effect was cleaned up while the camera was still starting
          // (e.g. React Strict Mode's mount, unmount, mount in development),
          // so the cleanup had no stream to stop. Stop it here, or the camera
          // would stay on.
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }

        if (videoRef.current && canvasRef.current) {
          const videoSettings = stream.getVideoTracks()[0].getSettings();
          const videoWidth = videoSettings.width || width;
          const videoHeight = videoSettings.height || height;

          // Update canvas dimensions to match video dimensions
          canvasRef.current.width = videoWidth;
          canvasRef.current.height = videoHeight;
        }
      } catch (err) {
        console.error("Error accessing webcam:", err);
      }
    };

    startVideoStream();

    const newSocket = io(API_URL, {
      transports: ["websocket"],
      auth: {
        userId: storedUserId, // Send userId in auth
        workoutName: workoutName || null, // Send workoutName if provided, otherwise null
      },
    });

    socketRef.current = newSocket;

    // The server remembers what to measure per connection, so tell it on
    // every connect: the first one and any automatic reconnect.
    newSocket.on("connect", () => {
      newSocket.emit("start_processing", {
        processingType: latestProps.current.processingType,
        side: latestProps.current.side,
      });
    });

    // --- Sending frames, with backpressure ---
    // The old loop pushed 30 frames a second no matter how fast the server
    // answered, so with a slower server the backlog (and the preview's lag)
    // kept growing. Now at most ONE frame is in flight: the next frame is sent
    // when the processed reply to the previous one arrives. That is exactly as
    // fast as the server can keep up with, capped at 30 fps.
    frameInFlightRef.current = false;
    recoveringRef.current = false;
    let frameTimer: NodeJS.Timeout; // the loop's next step; never more than one is pending

    const sendFrame = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      // After a timeout, the reply we gave up on may still arrive, and it
      // would look like the acknowledgement of a newer frame (replies carry
      // no frame id). So hold the next frame until replies have stopped.
      const lateRepliesArriving =
        recoveringRef.current &&
        performance.now() - lastReplyAtRef.current < LATE_REPLY_QUIET_MS;
      if (
        !video ||
        !canvas ||
        !context ||
        !newSocket.connected ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || // no camera frame yet
        lateRepliesArriving
      ) {
        // Not ready: look again in one frame's time.
        frameTimer = setTimeout(sendFrame, FRAME_INTERVAL_MS);
        return;
      }

      recoveringRef.current = false;
      lastCaptureAtRef.current = performance.now();
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        async (blob) => {
          const buffer = await blob?.arrayBuffer();
          if (cancelled) return; // the effect was cleaned up while encoding
          if (!buffer || !newSocket.connected) {
            // Encoding failed or the connection dropped, so nothing was sent
            // (Socket.IO would queue the frame and deliver it, stale, after
            // reconnecting). Start over.
            frameTimer = setTimeout(sendFrame, FRAME_INTERVAL_MS);
            return;
          }
          newSocket.emit("send_frame", buffer);
          frameInFlightRef.current = true;

          // Watchdog: no reply within a second means the frame or its reply
          // was lost. Give up on it and send another, so that one lost frame
          // cannot freeze the stream. (Started here, not at capture, so that
          // slow JPEG encoding in a background tab is not taken for a loss.)
          frameTimer = setTimeout(() => {
            frameInFlightRef.current = false;
            sendFrame();
            recoveringRef.current = true; // applies to the frames after this one
          }, REPLY_TIMEOUT_MS);
        },
        "image/jpeg",
        .8 // Set quality from 0 to 1
      );
    };

    sendFrame(); // start the loop

    newSocket.on("processed_frame", (frameData: ArrayBuffer) => {
      if (!isConnectedRef.current) {
        setIsConnected(true);
        isConnectedRef.current = true;
      }
      const blob = new Blob([frameData], { type: "image/jpeg" });
      const url = URL.createObjectURL(blob);
      if (imageRef.current) {
        const oldUrl = imageRef.current.src;
        imageRef.current.src = url;
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
        }
      }

      lastReplyAtRef.current = performance.now();

      // A frame is in flight, so this reply is its acknowledgement: send the
      // next frame, but no sooner than 1/30 s after the previous one. (With
      // nothing in flight the loop is already running and the reply is a
      // late one that the watchdog gave up on; then there is nothing to do.)
      if (frameInFlightRef.current) {
        frameInFlightRef.current = false;
        clearTimeout(frameTimer); // cancels the watchdog
        const sinceLastCapture = performance.now() - lastCaptureAtRef.current;
        frameTimer = setTimeout(
          sendFrame,
          Math.max(0, FRAME_INTERVAL_MS - sinceLastCapture)
        );
      }
    });

    // Handle measurement events
    newSocket.on("measurement_complete", ({ value }: { value: number }) => {
      // Fires at the moment of capture: show the angle and flash the preview.
      setMeasurementState({ status: "complete", value });
      setFlashAnimation(true);
      setTimeout(() => setFlashAnimation(false), 250);
    });

    newSocket.on("measurement_failed", ({ message }: { message: string }) => {
      setMeasurementState({ status: "failed", message });
    });

    // Fires after measurement_complete, once the snapshot and clip are stored.
    newSocket.on(
      "measurement_saved",
      ({ measurement }: { measurement: Measurement }) => {
        latestProps.current.onMeasurementSaved?.(measurement);
      }
    );

    return () => {
      cancelled = true;
      clearTimeout(frameTimer);
      // Remove every handler before disconnecting, so that nothing (such as a
      // late processed_frame) can restart the frame loop after this point.
      newSocket.off();
      newSocket.disconnect();
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [streaming, width, height, router, workoutName]);

  // Tell the server when the exercise type or the side changes while
  // connected. Deliberately not part of the effect above: switching sides must
  // not restart the camera or reconnect the socket.
  useEffect(() => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("start_processing", { processingType, side });
    }
  }, [processingType, side]);

  // Timers that move the measurement state on by themselves. Because this
  // effect is keyed on the state, React cancels the pending timer as soon as
  // the state changes (e.g. the server answers) or the component unmounts.
  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (measurementState.status === "in_progress") {
      // Safety net. The server always answers with measurement_complete or
      // measurement_failed, but if that answer is lost (say the connection
      // drops) the button must not stay disabled forever.
      timer = setTimeout(
        () =>
          setMeasurementState({
            status: "failed",
            message: "No answer from the server. Please try again.",
          }),
        MEASUREMENT_TIMEOUT_MS
      );
    } else if (measurementState.status === "complete") {
      // The captured angle is only shown briefly.
      timer = setTimeout(
        () => setMeasurementState({ status: "idle" }),
        CAPTURED_MESSAGE_MS
      );
    }
    return () => clearTimeout(timer);
  }, [measurementState]);

  const handleBeginMeasurement = () => {
    if (measurementState.status === "in_progress") return;

    const socket = socketRef.current;
    if (!socket?.connected) {
      // Do not emit while disconnected: Socket.IO would queue the event and
      // replay it on reconnect, starting a countdown nobody is waiting for.
      setMeasurementState({
        status: "failed",
        message: "Not connected to the server. Please try again in a moment.",
      });
      return;
    }

    socket.emit("begin_measurement");
    setMeasurementState({ status: "in_progress" });
  };

  return (
    <>
      <div
        className="relative rounded-lg p-1 bg-gradient-to-r from-blue-500 to-pink-500 z-10"
        style={{
          width: "100%",
          maxWidth: `${width}px`,
          height: "auto",
          aspectRatio: `${width} / ${height}`,
        }}
      >
        <div className="relative rounded-lg overflow-hidden">
          <video ref={videoRef} className="hidden" autoPlay playsInline />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 bg-white -z-10"></div>
          <img
            ref={imageRef}
            alt="Processed Video Stream"
            className={`w-full h-full object-cover z-10 ${
              flashAnimation ? "flash-animation" : ""
            }`}
          />
        </div>
        {!isConnected && (
          <div className="absolute inset-0 flex items-center justify-center bg-white bg-opacity-75">
            <h1 className="text-4xl text-black font-semibold">
              Connecting to camera...
            </h1>
          </div>
        )}
      </div>
      {includeButton && (
        <div className="flex flex-col justify-center items-center">
          <button
            onClick={handleBeginMeasurement}
            disabled={measurementState.status === "in_progress"}
            className="rounded-lg p-2 text-black mt-4 hover:bg-slate-50 shadow-md"
          >
            {measurementState.status === "in_progress"
              ? "Measuring..."
              : "Begin ROM Measurement"}
          </button>
          {measurementState.status === "complete" && (
            <p className="mt-2 font-semibold text-green-600">
              {/* Rounded down, like the clip captions on the progress page */}
              Captured {Math.floor(measurementState.value)}°
            </p>
          )}
          {measurementState.status === "failed" && (
            <p className="mt-2 text-center text-red-600">
              {measurementState.message}
            </p>
          )}
        </div>
      )}
    </>
  );
}
