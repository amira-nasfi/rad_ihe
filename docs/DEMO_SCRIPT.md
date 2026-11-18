# Présentation RadFlow V0 — 3 à 5 minutes

## 0:00–0:40 — Objectif et limites

« RadFlow est un prototype pédagogique inspiré du profil IHE Scheduled Workflow. Il montre comment les acteurs d’un service de radiologie coordonnent un examen. Les patients sont fictifs, les transactions sont simulées et aucune connexion hospitalière n’est établie. Ce logiciel n’est ni un PACS clinique, ni une implémentation IHE certifiée. »

Afficher Overview, cliquer sur Reset Demo. Présenter les compteurs issus de l’état de l’application et les cinq études initiales.

## 0:40–1:40 — Identité, prescription et planification

Ouvrir Demo Guide. Utiliser Next step trois fois, sans lancer la lecture automatique.

« Alex Morgan, RAD-1001, est déjà enregistré dans les données fictives. La première étape vérifie cette identité. Le prescripteur, Order Placer, demande ensuite un CT Head. Le système de planification, Order Filler, attribue CT-01 et un rendez-vous. Les exemples HL7 v2 sont représentés en JSON lisible : aucun message HL7 réel n’est transmis. »

Cliquer Next step pour la requête MWL. Ouvrir IHE Monitor et inspecter la requête.

« La modalité interroge une liste de travail DICOM. Cette opération est distincte de la prescription HL7. »

## 1:40–2:50 — Panne et récupération

Ouvrir Modality, sélectionner CT-01 et cliquer Query Worklist si nécessaire. Activer Inject patient-ID mismatch, puis Start Acquisition sur ST-DEMO.

« Une incohérence d’identité a été injectée volontairement. Elle bloque le démarrage : l’étude reste planifiée. Le journal affiche un échec explicite et le tableau de bord compte l’erreur non résolue. »

Afficher l’événement FAILED dans IHE Monitor, puis revenir à Modality. Cliquer Resolve patient-ID mismatch, puis Start Acquisition sur ST-DEMO.

« Après correction de la condition simulée, la même action réussit. L’échec reste dans l’historique avec la mention résolue. »

## 2:50–3:50 — Acquisition, stockage et affichage

Cliquer Complete Acquisition puis Send to PACS. Aller dans PACS et ouvrir ST-DEMO.

« MPPS indique la progression puis la fin de l’acquisition. Le stockage C-STORE est une opération séparée : terminer l’acquisition ne signifie pas que l’image est archivée. Ici, le transfert est également simulé. L’image affichée est un dessin SVG illustratif et non diagnostique. Les réglages de zoom et de contraste servent uniquement à la démonstration. »

## 3:50–4:30 — Bilan

Revenir au moniteur. Comparer les protocoles et les acteurs. Ne pas reprendre la lecture automatique après avoir avancé manuellement dans la modalité ; utiliser Reset Demo pour une nouvelle lecture complète.

« L’intérêt de RadFlow est de rendre visibles les responsabilités et les échanges. La prochaine étape serait une intégration technique avec un PACS de test, puis une validation basée sur les spécifications officielles. Le prototype actuel ne prouve aucune conformité IHE et ne doit jamais recevoir de données réelles. »

Variante : injecter PACS transfer failure juste avant Send to PACS. Vérifier que l’étude reste ACQUIRED, résoudre la panne et réessayer le transfert.
