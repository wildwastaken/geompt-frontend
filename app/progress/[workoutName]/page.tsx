"use client";

import { useState, useRef, useEffect } from "react";
import { Line } from "react-chartjs-2";
import "chart.js/auto";
import type { ChartOptions } from "chart.js";
import Image from "next/image";
import LiveVideoFrame from "@/components/ui/LiveVideoFrame";
import exercisesData from "@/public/rom_exercises.json";
import BackArrow from "@/components/ui/BackArrow";
import { API_URL } from "@/lib/config";
import type { Measurement, Side } from "@/lib/types";

const WorkoutProgressPage = ({
    params,
}: {
    params: { workoutName: string };
}) => {
  const { workoutName } = params;

  const [processingType, setProcessingType] = useState("");
  const [description, setDescription] = useState("");
  const [title, setTitle] = useState("");
  const [dataPoints, setDataPoints] = useState<Measurement[]>([]);
  const [enlargedMedia, setEnlargedMedia] = useState<Measurement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const clipRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [userId, setUserId] = useState("");
  const [aiMessage, setAiMessage] = useState("");
  const [side, setSide] = useState<Side>("right"); // the side being measured and shown
  const sideStorageKey = `side:${workoutName}`; // the choice is remembered per workout

  // Fetch exercise data
  useEffect(() => {
    const exercise = exercisesData.find((ex) => ex.name === workoutName);
    if (exercise) {
      setProcessingType(exercise.processingType);
      setDescription(exercise.description);
      setTitle(exercise.title);
    } else {
      console.warn(`Exercise with name ${workoutName} not found.`);
    }
  }, [workoutName]);

  useEffect(() => {
    // Check if the userId is stored in localStorage
    const storedUserId = localStorage.getItem("userId");
    if (storedUserId) {
      setUserId(storedUserId);
    }
  }, []);

  // Restore the side chosen last time for this workout. Done in an effect
  // because localStorage does not exist while the page renders on the server.
  useEffect(() => {
    const storedSide = localStorage.getItem(sideStorageKey);
    if (storedSide === "left" || storedSide === "right") {
      setSide(storedSide);
    }
  }, [sideStorageKey]);

  const handleSideChange = (newSide: Side) => {
    setSide(newSide);
    localStorage.setItem(sideStorageKey, newSide);
    setAiMessage(""); // any guidance on screen was written for the other side
  };

  // Fetch data from the API
  useEffect(() => {
    if (!userId) return;
    const fetchData = async () => {
      try {
        const response = await fetch(
          `${API_URL}/api/users/${userId}/${workoutName}`,
          {
            headers: {
              "Content-Type": "application/json",
            },
          }
        );
        if (!response.ok) {
          throw new Error(`Error: ${response.statusText}`);
        }
        const data: Measurement[] = await response.json();
        // Sort data by timestamp ascending
        data.sort(
          (a, b) =>
            new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
        setDataPoints(data);
      } catch (error) {
        console.error("Failed to fetch data:", error);
      }
    };
    fetchData();
  }, [userId, workoutName]);

  // A measurement taken on this page has been stored: add it to the list so
  // the chart and the clips update without a reload.
  const handleMeasurementSaved = (measurement: Measurement) => {
    setDataPoints((prev) => [...prev, measurement]);
  };

  // Only the selected side is charted, listed and sent for guidance. Records
  // saved before sides were tracked have no `side`; they count as "right".
  // Old records can also lack a value or a snapshot (null); those are skipped
  // because they cannot be charted or shown as a clip.
  const sideDataPoints = dataPoints.filter(
    (dp) =>
      (dp.side ?? "right") === side && dp.value != null && dp.imageUrl != null
  );

  // Fetch guidance from the backend. Only the workout name and each
  // measurement's timestamp and angle are sent: the system prompt lives on the
  // server, and the patient's name never leaves the browser.
  const fetchExerciseGuidance = async () => {
    setAiMessage("Loading..."); // <-- Show loading immediately

    try {
      const response = await fetch(`${API_URL}/api/guidance`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workout: workoutName,
          measurements: sideDataPoints.map(({ timestamp, value }) => ({
            timestamp,
            value,
          })),
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `HTTP error! status: ${response.status} - ${
            errorText || response.statusText
          }`
        );
      }

      // Handle streaming response
      if (!response.body) {
        throw new Error("Response body is missing.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder(); // Defaults to utf-8
      setAiMessage(""); // reset message

      // Loop to read stream chunks
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break; // Exit loop when stream is finished
        }
        // Decode the chunk (Uint8Array) to text. `stream: true` keeps a
        // multi-byte character such as "°" intact when it is split across chunks.
        const chunkText = decoder.decode(value, { stream: true });
        // Append the decoded chunk to the existing message state
        setAiMessage((prev) => prev + chunkText);
      }
      // Stream processing complete
    } catch (error) {
      console.error("Error fetching exercise guidance:", error);
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      setAiMessage(
        `Sorry, we couldn't retrieve insights at this time. Error: ${errorMessage}`
      );
    }
  };

  // Wrapper function to trigger fetch
  const handleFetchGuidance = async () => {
    if (sideDataPoints.length > 0) {
      try {
        await fetchExerciseGuidance();
      } catch (error) {
        console.error("Error fetching exercise guidance:", error);
        setAiMessage("Sorry, there was an error getting your guidance.");
      }
    }
  };

  const recentPoints = sideDataPoints.slice(-14); // Last 14 or fewer, oldest first

  // X-axis labels from the real timestamps: "Dec 9", or "Dec 9, 2:41 PM" for
  // points that share a calendar day with another shown point (their labels
  // would otherwise be identical).
  const days = recentPoints.map((dp) => new Date(dp.timestamp).toDateString());
  const labels = recentPoints.map((dp, i) => {
    const sharesDay = days.indexOf(days[i]) !== days.lastIndexOf(days[i]);
    return new Date(dp.timestamp).toLocaleString(
      "en-US",
      sharesDay
        ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
        : { month: "short", day: "numeric" }
    );
  });
  const angles = recentPoints.map((dp) => dp.value);
  // A change smaller than about 5 degrees is within measurement noise (the
  // usual goniometer rule of thumb), so it is not shown as a trend.
  const TREND_MIN_DEG = 5;
  const change = angles.length < 2 ? 0 : angles[angles.length - 1] - angles[0];
  const trend =
    angles.length < 2 || Math.abs(change) < TREND_MIN_DEG
      ? "none"
      : change > 0
      ? "up"
      : "down";

  const chartData = {
    labels,
    datasets: [
      {
        label: "Degrees",
        data: angles,
        borderColor:
          trend === "up" ? "green" : trend === "down" ? "red" : "gray",
        backgroundColor: "rgba(0, 0, 0, 0)", // Transparent fill
        fill: false,
        tension: 0.4, // Smooth curves
      },
    ],
  };

  const chartOptions: ChartOptions<"line"> = {
    responsive: true,
    plugins: {
      legend: { display: false },
      title: {
        display: true,
        text: "Range of motion over time",
        font: { size: 18 },
      },
    },
    scales: {
      y: {
        // A fixed 0-180 degree axis: auto-scaling turned a 1-degree spread
        // between readings into what looked like a large swing.
        min: 0,
        max: 180,
        title: {
          display: true,
          text: "Degrees",
          font: { size: 16, weight: "bold" },
          color: "#333",
        },
        ticks: {
          stepSize: 30,
          callback: (value) => `${value}°`,
          color: "#555",
          font: { size: 14 },
        },
        grid: { color: "#e0e0e0" },
      },
      x: {
        title: {
          display: true,
          text: "Date",
          font: { size: 16, weight: "bold" },
          color: "#333",
        },
        ticks: {
          color: "#555",
          font: { size: 14 },
        },
        grid: { color: "#e0e0e0" },
      },
    },
    onClick: (evt, elements) => {
      if (elements.length > 0) {
        const index = elements[0].index;
        clipRefs.current[index]?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }
    },
  };

  // Scroll handlers
  const handleScrollLeft = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({
        left: -220,
        behavior: "smooth",
      });
    }
  };

  const handleScrollRight = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({
        left: 220,
        behavior: "smooth",
      });
    }
  };

  // Scroll to end on mount
  useEffect(() => {
    // Initialize refs array
    clipRefs.current = clipRefs.current.slice(0, labels.length);
    // Scroll to the end after a short delay to ensure content is rendered
    setTimeout(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollLeft =
          scrollContainerRef.current.scrollWidth;
      }
    }, 100);
  }, [labels.length]);

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-blue-100 to-purple-100 pb-8">
      <div className="relative ml-24">
        <BackArrow href="/progress" label="Assess" />
      </div>
      {/* Workout Title */}
      <h1 className="text-4xl text-black font-bold text-center mt-8 mb-4">
        {title || workoutName}
      </h1>
      {/* Workout Description */}
      <p className="text-xl text-center text-gray-600 mb-8 mx-4">
        {description}
      </p>
      {/* Side toggle: which side of the body is measured and shown */}
      <div className="flex justify-center gap-2 mb-4">
        {(["left", "right"] as const).map((option) => (
          <button
            key={option}
            onClick={() => handleSideChange(option)}
            aria-pressed={side === option}
            className={`px-3 py-1 rounded shadow-md capitalize ${
              side === option
                ? "bg-blue-500 text-white"
                : "bg-white text-black hover:bg-slate-50"
            }`}
          >
            {option}
          </button>
        ))}
      </div>
      {/* Live Video Frame */}
      <div className="flex justify-center mb-8">
        <div className="w-4/5 md:w-3/5">
          <LiveVideoFrame
            width={1024} // Reduced size to 80%
            height={576}
            processingType={processingType}
            streaming={true}
            includeButton={true}
            workoutName={workoutName} // so the backend files measurements under this workout
            side={side}
            onMeasurementSaved={handleMeasurementSaved}
          />
        </div>
      </div>

      {/* Single Workout Display */}
      <div className="rounded-lg shadow-md p-6 mb-6 text-center">
        {/* Workout Progress Chart */}
        <h2
          className={`text-3xl font-semibold mb-4 ${
            trend === "up"
              ? "text-green-600"
              : trend === "down"
              ? "text-red-600"
              : "text-gray-700"
          }`}
        >
          Progress Chart
        </h2>
        <div className="flex justify-center">
          <div className="w-3/4">
            <Line data={chartData} options={chartOptions} />
          </div>
        </div>

        <div className="flex flex-col items-center mt-4">
          <button
            onClick={handleFetchGuidance}
            className="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600"
          >
            Get PT Guidance
          </button>
          {aiMessage !== "" && (
            <div className="mt-6 p-4 bg-white rounded-lg shadow-md w-3/4">
              <p className="text-lg text-gray-700">{aiMessage}</p>
            </div>
          )}
        </div>

        {/* Recent Clips Section */}
        <div className="mt-8">
          <h3 className="text-2xl font-bold text-black mb-6">Recent Clips</h3>
          <div className="flex items-center justify-center">
            <button
              onClick={handleScrollLeft}
              className="mr-6 text-2xl text-black bg-white rounded-full p-3 shadow-md"
            >
              ←
            </button>
            <div
              ref={scrollContainerRef}
              className="flex space-x-8 overflow-x-auto w-4/5 scroll-smooth p-4"
              style={{ scrollBehavior: "smooth" }}
            >
              {recentPoints.map((clip, index) => {
                const date = new Date(clip.timestamp);
                const formattedDate = date.toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                });
                return (
                  <div
                    key={index}
                    className="flex-shrink-0 relative transition-transform duration-300 hover:scale-105"
                    ref={(el) => {
                      clipRefs.current[index] = el;
                    }}
                  >
                    <div className="border-2 border-gray-300 rounded-lg p-3">
                      <div
                        className="relative cursor-pointer"
                        onClick={() => {
                          setEnlargedMedia(clip);
                          // A playable (H.264) clip plays in the overlay;
                          // any other clip can only be downloaded.
                          if (clip.playable) return;
                          // Trigger download
                          const link = document.createElement("a");
                          link.href = clip.videoUrl; // Assuming clip has a videoUrl property
                          link.download = `video-${formattedDate}.mp4`; // Set the desired file name
                          document.body.appendChild(link);
                          link.click();
                          document.body.removeChild(link);
                        }}
                      >
                        <Image
                          src={clip.imageUrl}
                          alt={`Clip with angle ${Math.floor(
                            clip.value
                          )}° on ${formattedDate}`}
                          width={200}
                          height={150}
                          className="object-cover rounded-lg"
                        />
                        {/* Play button overlay */}
                        <div className="absolute inset-0 flex items-center justify-center">
                          <svg
                            className="w-12 h-12 text-white opacity-75"
                            fill="currentColor"
                            viewBox="0 0 20 20"
                          >
                            <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
                          </svg>
                        </div>
                      </div>
                      {/* Caption */}
                      <p className="text-sm font-semibold text-center mt-2 bg-white bg-opacity-75 rounded py-1 px-2 shadow-sm text-black">
                        {formattedDate} - {Math.floor(clip.value)}°
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              onClick={handleScrollRight}
              className="ml-6 text-2xl text-black bg-white rounded-full p-3 shadow-md"
            >
              →
            </button>
          </div>
        </div>
      </div>

      {/* Enlarged Media Overlay */}
      {enlargedMedia && (
        <div
          className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50"
          onClick={() => setEnlargedMedia(null)}
        >
          <div
            className="relative bg-white p-2 rounded-lg shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {enlargedMedia.playable ? (
              <video
                src={enlargedMedia.videoUrl}
                controls
                autoPlay
                className="max-w-full max-h-[80vh] rounded-lg"
              />
            ) : (
              <Image
                src={enlargedMedia.imageUrl}
                alt="Enlarged Media"
                width={800} // Set the desired width
                height={600} // Set the desired height
                className="max-w-full max-h-[80vh] rounded-lg cursor-pointer"
                onClick={() => {
                  const link = document.createElement("a");
                  link.href = enlargedMedia.videoUrl;
                  link.download = "video.mp4"; // You can set the desired file name here
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
              />
            )}
            <button
              onClick={() => setEnlargedMedia(null)}
              className="absolute top-2 right-2 bg-red-500 text-white rounded-full p-1"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkoutProgressPage;
