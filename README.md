# RadFlow V0 — IHE Scheduled Workflow Simulator

A local educational React + TypeScript + Vite application. All patients are fictional, all exchanges are **SIMULATED**, and images are drawn, non-diagnostic SVG illustrations. No backend, authentication, paid APIs or hospital connections.

## Run

Requires Node.js 20.19+ or 22.12+ and npm. From this folder:

```powershell
npm install
npm run dev
```

Open the Local URL printed by Vite (usually http://127.0.0.1:5173). Keep the terminal running. To create a production bundle and run domain checks:

```powershell
npm run build
npm test
```

The production output is in `dist/`. Serve it over HTTP; do not open index.html directly from the filesystem. To preview the production build: `npx vite preview --host 127.0.0.1`.

## Implemented scope

- Eight responsive screens: Overview, Patients, Orders, Schedule, Modality, PACS, IHE Monitor, Demo Guide.
- Four fictional patients and five studies with mixed statuses. Alex Morgan (RAD-1001) is present at startup.
- Validated registration, unique IDs, patient search/details and linked studies, order creation and modality-matched scheduling.
- State machine: REQUESTED → SCHEDULED → IN_PROGRESS → ACQUIRED → ARCHIVED. Device worklist queries, separate MPPS updates and storage, SVG viewer with zoom/contrast.
- Live transaction monitor with protocol/status filters, event metadata, readable JSON approximation payloads and teaching explanations.
- Deterministic identity mismatch and PACS failure. Resolve the injected condition and retry the blocked action. Failed audit entries remain visible as resolved; Overview counts unresolved failures.
- Guided playback with pauses and Next step. Previous explanation reviews text without undoing clinical workflow state. Reset restores seeds and clears events/faults. The demo uses the same domain actions as manual controls; the first stage verifies Alex's existing registration.
- Versioned localStorage persistence, fallback for incompatible or invalid storage, session-only notice if storage cannot be written.

## Quick demonstration

1. Click Reset Demo, then Run Guided Demo. Playback creates ST-DEMO (CT Head) and opens its synthetic image.
2. For manual use, Patients → add fictional patient; Orders → create exam; Schedule → choose date/time and Schedule.
3. Modality → select matching device → Query Worklist → Start Acquisition → Complete Acquisition → Send to PACS.
4. PACS → Open viewer; IHE Monitor → Inspect any event.
5. To demonstrate faults, pause before Start Acquisition or Send to PACS, inject the corresponding failure in Modality, perform the action, inspect the failed event, Resolve, then retry.

## Architecture

`src/domain/` contains pure state transitions and tests. `src/data/` holds seed data. `src/pages/` holds the application screens; `src/components/` contains the shared study table, and `src/styles/` contains responsive CSS. A single React state owns the simulation. No routing server is required; navigation is in-app.

## Limits

This models a simplified subset of SWF. JSON payloads are educational HL7 v2-style and DICOM operation approximations, not encoded HL7 messages or DICOM objects. The viewer renders an abstract illustration for every modality. No storage commitment, reporting, cancellation, patient merge, concurrent user editing, real networking or conformance claims. Local browser storage is unsuitable for clinical data. Use fictional data only.

See `docs/IHE_SWF_MAPPING.md`, `docs/DEMO_SCRIPT.md` (French), and `NEXT_STEPS.md`.
