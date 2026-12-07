---
title: "Margaret Hamilton et les alarmes 1201 et 1202 de la descente vers la Lune"
name: "Margaret Hamilton"
years: "née en 1936"
role: "Direction du logiciel de bord Apollo et ordonnancement par priorité"
theme: "fiabilite"
excerpt: "En juillet 1969, l'ordinateur d'Apollo 11 affiche des alarmes inconnues des astronautes en pleine descente. Le logiciel conçu au MIT sous la direction de Margaret Hamilton continue pourtant à faire l'essentiel."
---

## L'histoire

Margaret Hamilton, née en 1936, travaille d'abord au MIT sur des projets de prévision météo, puis rejoint le MIT Instrumentation Laboratory, qui conçoit le système de guidage du programme Apollo. Elle y dirige la division chargée du logiciel de bord. Les programmes sont écrits pour l'Apollo Guidance Computer, un ordinateur dont la mémoire et la puissance sont minuscules à l'échelle actuelle.

Le 20 juillet 1969, pendant la descente du module lunaire d'Apollo 11, l'ordinateur affiche des alarmes de programme numérotées 1202, puis 1201. Les astronautes ne les ont pas vues en simulation sous cette forme. À Houston, l'équipe de contrôle doit décider vite si la descente continue. Le responsable du guidage, Steve Bales, appuyé par ses collègues, donne le feu vert : l'ordinateur continue de faire fonctionner ce qui est nécessaire à l'atterrissage. Hamilton n'était pas dans la salle de contrôle, mais l'architecture qui a rendu cette décision possible était celle de son équipe.

## Ce qu'elle a inventé

Ces alarmes indiquaient que l'ordinateur était surchargé de travail : des tâches de calcul s'accumulaient plus vite qu'il ne pouvait les traiter, à cause de données parasites venant d'un radar. Le logiciel avait été conçu pour cette situation. Chaque tâche avait une priorité. Quand les ressources manquaient, le système redémarrait proprement, abandonnait les tâches les moins importantes et conservait celles qui étaient vitales, comme le guidage de la descente. L'ordinateur a ainsi continué l'essentiel pendant que des tâches secondaires étaient délestées.

Hamilton a aussi insisté sur la détection d'erreurs et la prise en compte des erreurs humaines. Selon son récit, sa fille, alors petite, avait lancé par accident dans un simulateur un programme qui ne devait pas l'être en vol, effaçant des données de navigation. Elle proposa de protéger le logiciel contre ce cas ; l'idée fut jugée superflue, car les astronautes étaient formés pour ne pas faire cela. Lors d'Apollo 8, une erreur du même genre s'est pourtant produite. Elle a par ailleurs contribué à populariser l'expression « software engineering », pour faire reconnaître la programmation comme une discipline d'ingénierie. Elle a reçu la médaille présidentielle de la Liberté en 2016.

## Ce que ça change pour nous

Hamilton a mis en pratique ce que les SRE appellent la dégradation gracieuse : quand le système est surchargé, il vaut mieux perdre des fonctions secondaires que tout perdre. Les files de priorité, le délestage de charge (*load shedding*), les limites de débit, les budgets d'erreur et les modes dégradés dans nos services reprennent la même idée. Les décisions de ce qui est essentiel doivent être prises avant l'incident, pas pendant.

Elle montre aussi l'importance de rendre les alarmes lisibles et de prévoir l'erreur humaine : un bon système part du principe que l'opérateur fera une faute, un jour.

> [!NOTE]
> Le logiciel d'Apollo n'est pas l'œuvre d'une seule personne : des centaines de personnes y ont travaillé, et Hamilton en a dirigé une partie. L'expression « software engineering » existait avant elle, notamment dans des conférences de l'OTAN en 1968 ; elle a contribué à la populariser plutôt qu'à l'inventer. La célèbre photo où elle se tient à côté d'une pile de listings correspond bien au code du logiciel de guidage, mais c'est une mise en scène, non un exploit de saisie individuel.
