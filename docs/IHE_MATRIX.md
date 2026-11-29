# Matrice IHE — laboratoire pédagogique RadFlow

Référence consultée : [IHE RAD Technical Framework Rev. 23.0, Final Text, 8 août 2025](https://profiles.ihe.net/RAD/), [Volume 2](https://www.ihe.net/uploadedFiles/Documents/Radiology/IHE_RAD_TF_Vol2.pdf). Les sections `4.n` correspondent aux transactions `RAD-n`. Les vérifications de code et les tests locaux ne constituent pas une validation de conformité IHE.

| Profil | Acteur source → destinataire | Transaction / section RAD TF-2 | Option / périmètre | Implémentation | Test ou trace | Limites |
|---|---|---|---|---|---|---|
| SWF.b | ADT → DSS/Order Filler | RAD-1, §4.1 | A04, HL7 2.5.1 | `hl7Engine.ts`, `inboundHl7.ts`, MLLP :12575 | `core.test.ts` : client externe et effet métier, passé | Sous-ensemble de champs ; pas toute la gestion des rencontres |
| SWF.b | Order Placer → DSS/OF | RAD-2, §4.2 | OMG O19, NW/CA | Socket :12575, validation et adaptation métier | Test de prescription entrante passé ; test Fastify non exécuté | Réponse ACK applicative limitée ; dialogue complet ORG O20 des New/Change Orders à compléter |
| SWF.b | DSS/OF → Order Placer | RAD-3, §4.3 | OMG O19, notification SC | Récepteur :12576 | Traces MLLP capturées ; test complet non exécuté | Pas d'ordres initiés par le filler avec dialogue ORG |
| SWF.b | DSS/OF → Image Manager | RAD-4, §4.4 | OMI O23 + IPC | Récepteur :12577, boîte de réception par acteur | Trace ACK et IPC ; non exécuté dans cette session | Gestion complète des répétitions/conditions HL7 à valider |
| SWF.b | Acquisition Modality → DSS/OF | RAD-5, §4.5 | MWL, station/modalité/patient | C-FIND, :10404 RADFLOW_RIS | `protocols.test.ts`, `verify-demo.ts` ; non exécutés | Date et toutes les combinaisons Broad Query non validées |
| SWF.b | Modality → PPS Manager + DSS/OF groupés | RAD-6 / RAD-7, §4.6 / §4.7 | IN PROGRESS / COMPLETED / DISCONTINUED | N-CREATE / N-SET, :10404 | Tests DIMSE écrits ; non exécutés | Forwarding vers un Image Manager indépendant non implémenté |
| SWF.b | Modality → Image Archive | RAD-8, §4.8 | Séries CT/MR classiques non compressées | C-STORE par fichier vers ORTHANC :4242, vérification indépendante des SOP UIDs par métadonnées d'archive | `verify-demo.ts` + compteurs `/api/data/progress/:studyId` ; non exécutés | Pas de preuve CT/IRM réelle fournie dans cette session |
| SWF.b | Modality ↔ Image Manager/Archive | RAD-10, §4.10 | Storage Commitment Push | N-ACTION puis N-EVENT-REPORT venant du répondeur ; AE callback RADFLOW_SCU :10404 | Test Orthanc instance absente et tests internes partiels écrits ; non exécutés | Source conservée ; attente bornée ; requêtes en attente non reprises automatiquement après crash |
| SWF.b | Image Display → Image Archive | RAD-14 / RAD-16, §4.14 / §4.16 | Study Root C-FIND puis C-MOVE | Destination RADFLOW_DISPLAY :10404, compteurs de C-STORE entrants | `/api/network/retrieve`, `verify-demo.ts` ; non exécutés | Réception en mémoire pour vérifier le retour, pas station diagnostique persistante |
| WIA | Image Display → archive DICOMweb | RAD-129, §4.129 | QIDO-RS études/séries | Proxy transparent vers plugin Orthanc | Trace HTTP du moniteur ; non exécutée | Pas de QIDO simulé en mode interne |
| WIA | Image Display → archive DICOMweb | RAD-107, §4.107 | WADO-RS metadata / instances | Octets multipart conservés ; visualiseur de pixels DICOM | Test géométrie/fenêtrage passé ; navigateur et vraie série non exécutés | Visualiseur spécifique au projet, sans OHIF/Cornerstone ; formats limités, validation visuelle requise |
| PIR / PAM | ADT → systèmes concernés | RAD-12 §4.12 | A08 / A40 | Adaptation locale et MLLP ; autorité vérifiée | Test autorité contradictoire passé | Réconciliation post-imagerie Orthanc non implémentée ; changement bloqué pour ne pas désynchroniser le PACS |
| SWF.b | DSS/OF → Image Manager | RAD-13, §4.13 | OMI O23 XO | Récepteur :12577 | Test domaine ; test réseau complet non exécuté | Sous-ensemble des mises à jour |
| IOCM | Change Requester → Image Manager | RAD-66, §4.66 | KOS pédagogique | Générateur KOS et C-STORE internes existants | Test domaine passé | Propagation/rejet effectif Orthanc non validés ; action bloquée dans le parcours réel |
| BIR / CPI / KIN | Image Display | Profils d'affichage | Fenêtre/niveau, zoom, pan, mesures ; notes locales dans le simulateur | Visualiseur et outils locaux | Calcul de mesure testé ; affichage réel non exécuté | Pas de GSPS/KOS interopérable, pas de conformité profil affirmée |
| PIX / PDQ | Client pédagogique → index local | ITI-9 / ITI-21 non exécutées | Recherche REST maison | `queryPixPdq` | Test existant interne | Ni PIX HL7 ni PDQ HL7 réels |
| Consistent Time | Nœud pédagogique | ITI-1 non exécutée | Illustration d'horloge | Route explicitement pédagogique | `ntpExecuted:false` | Aucun paquet NTP ; aucune mesure de dérive prouvée |
| ATNA | Audit local | ITI-19 / ITI-20 non démontrées | Journal local XML/FHIR | `securityHub.ts` et événements | Test journal domaine passé | Pas de mTLS ni transport syslog vers un Audit Record Repository |
| IUA | Client / émetteur JWT local | Transactions IUA non démontrées | JWT HMAC de démonstration | Clé via environnement ou aléatoire par processus | Tests existants à réexécuter | Pas de fournisseur OAuth conforme ; émission de rôles en libre accès pour démonstration locale |

## Identifiants à montrer

Patient ID **et** autorité (PID-3 / IssuerOfPatientID), Placer/Filler Order Numbers, Accession Number, Requested Procedure ID, SPS ID, Study/Series/SOP Instance UIDs et MPPS UID. La génération des identifiants de prescription est figée avant l'envoi HL7 afin que le message et l'état final emploient le même Study UID.

## Références complémentaires

- [Orthanc Storage Commitment](https://orthanc.uclouvain.be/book/users/storage-commitment.html) : callback asynchrone et modalités déclarées.
- [Orthanc DICOMweb](https://orthanc.uclouvain.be/book/plugins/dicomweb.html).
- [DICOM courant](https://www.dicomstandard.org/current), PS3.4/PS3.7 (services), PS3.15 (confidentialité), PS3.18 (web) ; fenêtrage PS3.3 §C.11.2.1.2.
- [IHE IT Infrastructure](https://profiles.ihe.net/ITI/).

Les assertions historiques « phases terminées » du prototype ne sont pas une preuve d'interopérabilité. Consulter [VERIFICATION.md](VERIFICATION.md) pour les résultats réellement obtenus.
