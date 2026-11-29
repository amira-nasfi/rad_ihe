# Démonstration française — 5 à 7 minutes

Préparer d'abord les deux séries autorisées, les services et la vérification décrits dans le README. Ce script décrit le parcours à réaliser ; les scénarios CT/IRM n'ont pas pu être exécutés dans l'environnement de développement actuel.

**0:00–0:40 — Cadre.** « RadFlow est un laboratoire pédagogique d'interopérabilité radiologique. Le patient et la prescription sont fictifs. La modalité est émulée à partir d'une acquisition réelle autorisée ; elle ne pilote aucun scanner. Les échanges MLLP et DIMSE empruntent de vrais sockets. Nous distinguons le mode simulation du mode réseau Orthanc. »

**0:40–1:40 — Identité et prescription CT.** Passer en Live Network Server. Ouvrir Demo Guide, sélectionner la source CT et lancer le scénario. Dans IHE Monitor, filtrer l'examen CT et ouvrir RAD-1 puis RAD-2. Montrer Patient ID + autorité, Placer/Filler Order Numbers et Accession Number. Premier arrêt sur preuve : **MSH-10 et MSA-2 correspondent ; l'ACK applicatif est AA**. Un AE/AR empêche d'avancer. RAD-3 va au récepteur du prescripteur et RAD-4 à celui de l'Image Manager.

**1:40–2:30 — Worklist et acquisition.** Montrer le C-FIND RAD-5 : la modalité interroge le RIS séparément de RAD-4. Deuxième arrêt sur preuve : **la réponse MWL contient le Patient ID et le Study UID de cette prescription**. Montrer SPS ID puis MPPS IN PROGRESS / COMPLETED et le MPPS UID. La fin d'acquisition et la fin du transfert sont deux étapes différentes. Le PPS Manager est groupé avec le RIS ; son forwarding indépendant reste une limite.

**2:30–3:40 — Archive et engagement.** Montrer RAD-8 : nombre attendu, accepté/refusé et vérifié dans Orthanc. Dans RAD-10, distinguer N-ACTION-RSP — demande acceptée — et N-EVENT-REPORT venant d'ORTHANC. Troisième arrêt sur preuve : **Transaction UID corrélé et tous les SOP Instance UIDs confirmés**. Une confirmation partielle laisse l'examen en STORED ; les sources sont conservées.

**3:40–4:40 — Vraies coupes.** Dans PACS, ouvrir l'examen. Quatrième arrêt sur preuve : **Study UID identique dans la prescription, Orthanc et le visualiseur**. Parcourir les coupes, modifier fenêtre/niveau, zoomer et déplacer. Pour le CT, expliquer slope/intercept ; pour une mesure, montrer le PixelSpacing valide. WIA emploie QIDO-RS RAD-129 et WADO-RS RAD-107. Le parcours DIMSE C-FIND/C-MOVE RAD-14/RAD-16 est distinct.

**4:40–5:40 — IRM.** Fermer le visualiseur, revenir à Demo Guide, sélectionner la source MR dans « IRM de bout en bout ». Exécuter le parcours puis montrer ses propres UIDs, son nombre de coupes et son affichage. Ne pas réutiliser le résultat CT comme preuve pour l'IRM.

**5:40–6:40 — Panne et reprise.** Créer un nouvel examen ; injecter PACS failure dans Modality avant le transfert. Le scénario s'arrête en ACQUIRED. Résoudre la panne puis reprendre le même scénario. Pour une panne réelle, `docker compose stop orthanc`, puis `docker compose start orthanc`. Le transfert vérifie les UIDs déjà présents et conserve les UIDs préparés. Exporter la trace du moniteur.

**6:40–7:00 — Périmètre.** « Ce parcours illustre un sous-ensemble de SWF.b et WIA. PIR post-imagerie, propagation IOCM, ATNA sécurisé, PIX/PDQ standard et IUA complet ne sont pas démontrés. La matrice distingue code implémenté, tests passés et vérifications non exécutées. Aucune conformité IHE n'est revendiquée. »
