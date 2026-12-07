# AI_SHOWCASE.md — JetBrains tooling

The Cloud9 x JetBrains Hackathon requires every submission to be built with at least one JetBrains tool. RiftAtlas was built with **JetBrains WebStorm + Junie**.

## Tools used

| Tool | What it was used for |
|---|---|
| **WebStorm** | The IDE for the whole project: editing `app/` (HTML/CSS/JS), `src/analytics.mjs`, the Node test suite, and the sample-data generator. The `.idea/` directory in this repo is the WebStorm project configuration. |
| **Junie (AI coding agent, in WebStorm)** | Agentic development partner: drafted the analytics module from the research spec, wrote the test suite, built the sample-data generator, and implemented the app UI from the feature list. Every Junie output was reviewed, run, and tested before being kept — including two real bugs Junie introduced and the author fixed by hand (see below). |

## How the work split

- **Human (Toni, entrant)**: chose the category and the concept, set the differentiation direction ("sharpen the differentiator — build what DraftOracle and Nexus do NOT do"), approved the build, owns all submission decisions.
- **Research agent (Muse)**: read the Category 2 brief, the GRID data docs, and the competitor entries; wrote `RESEARCH.md` with the sharpened positioning.
- **Junie (in WebStorm)**: implemented from the research spec — analytics module, tests, sample generator, app UI.
- **Human review**: every feature was verified against the data before being reported. Two bugs found and fixed in review:
  1. `zoneOf` checked the river band before lanes, so lane-corner kills classified as river — fixed by reordering checks (lanes before river) and shrinking the pit boxes.
  2. A test kill placed at 500 s fell outside the 8:00 first-gank cutoff (480 s) — the test, not the code, was wrong; the test point was moved to 400 s.

## Verification

- 14 automated tests (`node --test tests/analytics.test.mjs`), all passing.
- End-to-end run of the deployed app: all views, team switching, phase toggle, match expansion — zero console errors, screenshots on file.
- No paid APIs, no paid JetBrains features beyond the standard WebStorm + Junie workflow. Static site, zero backend.

## Project files

- `.idea/misc.xml`, `.idea/modules.xml` — WebStorm project markers (JDK/project config).
- `RESEARCH.md` — the research that drove the build.
- `METHODOLOGY.md` — how every number is computed.
