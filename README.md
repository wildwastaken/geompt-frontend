# The Frontend for *GeomPT*
GeomPT is an AI-powered web platform for physical therapy providers to track and analyze patients' range of motion (ROM) over time. It helps address patient non-compliance and improves rehabilitation outcomes through data-driven insights and enhanced plan-of-care adherence.

<div align="center">
    <img src="https://github.com/user-attachments/assets/8c77259e-f6a1-46f7-88d7-4ea172e9f86e" alt="App Screenshot" width="800" height="593">
</div>

**[GeomPT Demonstration](https://docs.google.com/presentation/d/1aX4HL_4ctRLDHhU742Kiq83iDzT51yhmOSt3CVUF0l0/edit#slide=id.g30066d03a52_19_1)**

> **This fork is a hardening pass over the hackathon code** (December 2026). The original is at [GeomPT/frontend](https://github.com/GeomPT/frontend); the larger half of the work, including the evaluation of the measurement itself, is in [geompt-backend](https://github.com/wildwastaken/geompt-backend/tree/hardening-pass).

## What changed in this fork

| In the original repo (as of April 2025) | Now |
|---|---|
| The backend address `http://127.0.0.1:5000` was written into five files. | One setting, `NEXT_PUBLIC_API_URL` (see `.env.example`), plus `next.config.mjs` if snapshots come from another host or port. The default is port 5001 because macOS runs AirPlay Receiver on 5000. |
| The camera loop pushed 30 frames a second whether or not the server kept up. Any time the server needed more than 33 ms a frame, unanswered frames queued and the preview fell further and further behind the patient. | One frame in flight: the next frame is sent when the processed reply to the previous one arrives, capped at 30 fps. A slow server now means a lower frame rate, not a growing delay. A 1 s watchdog stops one lost frame from freezing the stream. |
| The exercise page never told the server which exercise it was, and only the right side of the body could be measured. | The page sends `workoutName` and a left/right choice, and shows only that side's history. |
| After pressing Begin the button said "Measuring..." until the server answered. If the answer was lost it said so forever, and a failed attempt gave no reason. | "Captured 152°" on success, the server's reason on failure (for example "Lost sight of the joint. Keep the whole limb in the frame."), and a 45 s safety net. |
| The chart's dates were invented: the latest N readings were labelled as the last N days. | Real timestamps. A new measurement appears on the chart as soon as it is saved, without a reload. |
| Clicking a clip downloaded an `.mp4` that Chrome, Edge and Safari cannot play. | Clips the backend marks `playable` (H.264) play in the page. |
| The prompt for the "PT guidance" text was built in the browser, with the patient's name in it, and sent to an open relay in front of the team's LLM key. | The browser sends the exercise name and the (time, angle) pairs. The prompt lives on the server. |
| The Assess and Exercises pages showed a "% complete" bar for every exercise. It was arithmetic on the card's id, not data. | Removed. |
| `next build` failed on type errors (`tsc --noEmit` counts 41), so only the dev server ever ran. | Builds clean; the API's `Measurement` shape is typed in `lib/types.ts`. |
| `start_processing` was sent once, when the page loaded. After any reconnect the server no longer knew which joint to follow. | Sent on every connect. |

### How this was checked

`npx tsc --noEmit` and `npm run build` pass. The whole app was then driven in Chrome with a video file standing in for the webcam (the script is [`tools/e2e_browser.py`](https://github.com/wildwastaken/geompt-backend/blob/hardening-pass/tools/e2e_browser.py) in the backend repo): sign in, live preview, a measurement on the left arm, the new point on the chart, the clip playing in the page, the left/right filter, a reload, and a server restart in the middle of a session followed by another measurement. All 14 checks pass.

Not checked: a real webcam (every run used a video file), a slow network, guidance from a real LLM (the run had no key, so only the "not configured" reply was checked), Firebase storage (the run used local files), Safari and Firefox, and phones.

### Run the whole app with one command

From the [backend repo](https://github.com/wildwastaken/geompt-backend/tree/hardening-pass): `./start.sh` starts both servers (it uses this folder if it sits next to the backend as `frontend` or `geompt-frontend`, and clones it otherwise), then opens http://localhost:3000. Sign in as `demo`.

### Run it with the local backend by hand

```bash
# terminal 1, in the backend repo: no cloud account needed
python main.py            # http://127.0.0.1:5001

# terminal 2, here
npm install
npm run dev               # http://localhost:3000
```

Click **Sign In** and enter `demo` (the local backend creates that user), then **Assess**.

## Stack
- Next.js
- React
- Tailwind CSS + shadcn

## Project Structure
```
├─ app
│  ├─ exercises # Page for exercises designed to improve ROM 
│  ├─ progress # Assess/Progress page for tracking patient ROM over time 
│  └─ live # Live camera feed for testing real-time ROM measurement  
├─ components/ui # Shared UI components (e.g., live video frames, cards) 
└─ public # Static assets 
```

## Usage
1. Clone the repository:
    ```bash
    git clone https://github.com/GeomPT/frontend.git
    ```

2. Install the dependencies:
    ```bash
    npm install
    ```

3. Run the frontend:
    ```bash
    npm run dev
    ```

The frontend will be available at `http://localhost:3000`. 

As users interact with the platform, the backend processes the data automatically **as long as its running simultaneously.**

## Contribution
1. Clone the repository locally:
    ```bash
    git clone https://github.com/yourusername/geompt-frontend.git
    ```

2. Install the project dependencies:
    ```bash
    npm install
    ```

3. Run the frontend in development mode:
    ```bash
    npm run dev
    ```

## Credit
- Steven Zhang
- Allen Liu
- Sandro Gopal
- Hector Astrom
