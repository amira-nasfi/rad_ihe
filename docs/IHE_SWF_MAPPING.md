# Educational Actor and Operation Mapping (IHE Scheduled Workflow.b)

RadFlow models the departmental ordering, scheduling, acquisition, storage, storage commitment and viewing pathway defined by **IHE Scheduled Workflow.b (SWF.b)** in the [IHE Radiology Technical Framework](https://profiles.ihe.net/RAD/) (Rev. 23.0, Final Text 2025-08-08).

> [!IMPORTANT]
> This educational application makes **no claim of coverage, conformance or certification**. All patient identities and studies are fictional, and all clinical images are synthetic, non-diagnostic illustrations.

## 1. Actor and Transaction Mapping

| RadFlow Module | IHE SWF.b Actor | Transaction | Standard / Service | Direction |
|---|---|---|---|---|
| **Patients** | ADT Patient Registration | **RAD-1** Patient Registration | HL7 v2.5.1 `ADT^A04` / `ADT^A01` (MLLP) | ADT → Order Placer & DSS/Order Filler |
| **Patients** | ADT Patient Registration | **RAD-12** Patient Update | HL7 v2.5.1 `ADT^A08` / `ADT^A40` (MLLP) | ADT → Order Placer, DSS/OF & Image Manager |
| **Orders** | Order Placer | **RAD-2** Placer Order Management | HL7 v2.5.1 `OMG^O19` / `ORM^O01` (MLLP) | Order Placer → DSS/Order Filler |
| **Orders / Schedule** | DSS / Order Filler | **RAD-3** Filler Order Management | HL7 v2.5.1 `OMG^O19` / `ORM^O01` (MLLP) | DSS/Order Filler → Order Placer |
| **Schedule** | DSS / Order Filler | **RAD-4** Procedure Scheduled | HL7 v2.5.1 `OMI^O23` / `ORM^O01` (MLLP) | DSS/Order Filler → **Image Manager** |
| **Schedule** | DSS / Order Filler | **RAD-13** Procedure Update | HL7 v2.5.1 `OMI^O23` / `ORM^O01` (MLLP) | DSS/Order Filler → Image Manager |
| **Modality (Worklist)** | Acquisition Modality | **RAD-5** Query Modality Worklist | DICOM MWL `C-FIND` (`1.2.840.10008.5.1.4.31`) | Acquisition Modality → DSS/Order Filler |
| **Modality (Start)** | Acquisition Modality | **RAD-6** Modality Procedure Step In Progress | DICOM MPPS `N-CREATE` (`1.2.840.10008.3.1.2.3.3`) | Acquisition Modality → **PPS Manager** → DSS/OF & Image Manager |
| **Modality (Complete)** | Acquisition Modality | **RAD-7** Modality Procedure Step Completed / Discontinued | DICOM MPPS `N-SET` (`1.2.840.10008.3.1.2.3.3`) | Acquisition Modality → **PPS Manager** → DSS/OF & Image Manager |
| **Modality (Store)** | Acquisition Modality | **RAD-8** Modality Images Stored | DICOM Storage `C-STORE` | Acquisition Modality → Image Archive |
| **Modality (Commit)** | Acquisition Modality | **RAD-10** Storage Commitment | DICOM Storage Commitment Push `N-ACTION` / `N-EVENT-REPORT` (`1.2.840.10008.1.20.1`) | Acquisition Modality ↔ Image Manager |
| **Viewer** | Image Display | **RAD-14** Query Images / **RAD-16** Retrieve Images | DICOM Query/Retrieve `C-FIND` / `C-MOVE` (or WIA DICOMweb) | Image Display ↔ Image Manager / Image Archive |

## 2. Key Architectural Distinctions in SWF.b

1. **RAD-4 Procedure Scheduled targets the Image Manager, not the Modality.**
   When the Department System Scheduler / Order Filler schedules an order, it sends `RAD-4` (`OMI^O23` / `ORM^O01`) to the **Image Manager / Image Archive** so the PACS can prepare the Requested Procedure context and pre-fetch relevant prior studies. The Acquisition Modality never receives HL7 scheduling messages; it discovers scheduled work exclusively by querying the DICOM Modality Worklist (`RAD-5`).
2. **Modality Worklist (`RAD-5`) is always a DICOM C-FIND query, never an HL7 message.**
   Both the *Broad Worklist Query* (by modality, station AE title, and date) and *Patient-Based Worklist Query* (by patient ID / name) options are supported.
3. **MPPS (`RAD-6` / `RAD-7`) routes through the Performed Procedure Step Manager (PPSM).**
   The Acquisition Modality sends `N-CREATE` (`IN PROGRESS`) and `N-SET` (`COMPLETED` or `DISCONTINUED`) to the PPS Manager, which forwards the notifications to both the DSS/Order Filler and the Image Manager. Per RAD TF-1 Section 34.1.1.5, the PPS Manager forwarding capability can be toggled via configuration to prevent forwarding loops when grouped systems coexist.
4. **MPPS Completion (`RAD-7`) does not imply image storage (`RAD-8`) or archival commitment (`RAD-10`).**
   Completing the acquisition transitions the study to `ACQUIRED`. Sending instances via `C-STORE` (`RAD-8`) transitions the study to `STORED`. Only after `RAD-10` Storage Commitment (`N-ACTION` request and `N-EVENT-REPORT` confirmation) is the study marked `ARCHIVED`. For backward compatibility with the V0 guided demo, a single-click archive convenience action performs `RAD-8` + `RAD-10` in sequence.
5. **SWF.b Real-World Data Model Identifiers.**
   Every study maintains a 1:1 relationship between `PlacerOrderNumber` and `FillerOrderNumber` (= DICOM Imaging Service Request), an `AccessionNumber` (`0008,0050`), a `RequestedProcedureID`, a `StudyInstanceUID` (`2.25.<uuid-int>`), and explicit `ScheduledProcedureStep` and `PerformedProcedureStep` collections.

## 3. Simulation Mode vs. Network Mode

- **Simulator Mode (Browser-Only):** Executes the pure TypeScript reducer in `shared/domain` with `localStorage` persistence (`radflow-v2`, auto-migrating `radflow-v1`).
- **Network Mode (Node Backend + DIMSE + MLLP + Orthanc):** Executes real DICOM DIMSE associations (`C-ECHO`, `C-FIND` MWL, `N-CREATE`/`N-SET` MPPS, `C-STORE`, `N-ACTION`/`N-EVENT-REPORT` Storage Commitment) and real HL7 v2.5.1 MLLP messages (`ADT^A04`, `ADT^A08`, `OMG^O19`, `OMI^O23` with `MSA`/`ERR` acknowledgements), with live Server-Sent Events streaming to the IHE Monitor.

See [IHE_PROFILES.md](IHE_PROFILES.md) and [IHE_ITI_PROFILES.md](IHE_ITI_PROFILES.md) for the complete profile reference.
