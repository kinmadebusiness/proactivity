# What survived the experiment

## A deadline belongs to the task

In a private trial on 8 December 2026, an agent received a first result, checked it and chose a 90-second deadline. A relay delivered the next event. The agent produced a second result, checked it and stopped. No one sent it a follow-up between the calculations. The relay and its provider were necessary for that delivery. The included replay reproduces the state transitions locally using a scripted decision and a simulated clock.

## What to try breaking

| Intervention | Observable result |
| --- | --- |
| Repeat the same save after losing the reply | The original receipt returns. Reusing the ID with different content fails. |
| Close SQLite between turns | The new process can recover a versioned record and the outstanding deadline. |
| Ask two turns to replace one deadline | A stale revision is rejected. |
| Poll twice after the deadline | Only the first claim is available. |
| Finish without another scheduled action | No pending wake remains. |
| Revoke the agent’s grant | The owner retains the record while the former agent loses access. |

These observations concern local state. A crash between an external side effect and its acknowledgement still needs reconciliation at the destination. A scheduler can deliver an event to an agent that has forgotten its goal. Save a short handoff with the decision, the evidence and the next unresolved question. Do not copy entire conversations.

## Ce que l’on a appris

Pendant l’essai privé, l’agent a lui-même choisi de revenir 90 secondes après son premier résultat. Un relais devait encore lui rendre la main. Le test public remplace ce relais par un appel local et avance une horloge fictive. Il permet de contrôler la reprise sans dépendre d’un fournisseur.

Trois informations ont des durées de vie différentes. La note doit survivre au processus. L’échéance doit pouvoir être remplacée. Le droit d’agir doit pouvoir disparaître. On les vérifie séparément.

Pour reproduire la partie la plus instructive, remplacer la seconde 89 par la seconde 90 dans le premier contrôle de la démo. Le premier appel récupère alors l’événement. Un second appel ne peut plus le réclamer. Rétablir ensuite la valeur initiale. Ce comportement protège la file locale. Pour une action extérieure, il faut aussi vérifier le résultat auprès de sa destination.

La fermeture du service laisse une question ouverte. Quelle quantité d’information suffit à reprendre correctement une tâche plusieurs jours plus tard ? Les tests vérifient que l’information revient. Ils ne mesurent pas la qualité de la décision suivante.
