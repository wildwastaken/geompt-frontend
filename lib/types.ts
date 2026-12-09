// Which side of the body is measured.
export type Side = "left" | "right";

// One saved range-of-motion measurement, as returned by
// GET /api/users/:userId/:workout and by the `measurement_saved` socket event.
export type Measurement = {
  timestamp: string; // ISO 8601, UTC
  value: number; // peak joint angle, in degrees
  imageUrl: string; // snapshot taken at the peak
  videoUrl: string; // short clip around the peak
  side?: Side; // absent on records saved before sides were tracked: treat as "right"
  playable?: boolean; // true: H.264, plays in a <video> tag. false or absent: download only
};
