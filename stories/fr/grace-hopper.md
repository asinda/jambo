---
title: "Grace Hopper apprend aux ordinateurs à traduire de l'humain"
name: "Grace Hopper"
years: "1906–1992"
role: "Premier compilateur (A-0) et langage proche de l'anglais (FLOW-MATIC)"
theme: "langages"
excerpt: "Mathématicienne et officière de la Marine américaine, Grace Hopper défend dès 1952 l'idée qu'un programme peut être écrit dans un langage lisible, puis traduit automatiquement en code machine."
---

## L'histoire

Grace Murray Hopper naît en 1906 à New York. Elle obtient un doctorat de mathématiques à Yale en 1934 et enseigne à Vassar. Pendant la Seconde Guerre mondiale, elle entre dans la réserve de la Marine américaine et est affectée à Harvard, où elle travaille avec Howard Aiken sur le Mark I, un calculateur électromécanique, puis sur le Mark II.

C'est là qu'a lieu l'anecdote la plus connue : le 9 septembre 1947, les opérateurs du Mark II retrouvent un papillon de nuit coincé dans un relais. Il est collé dans le journal de bord, avec la mention qu'il s'agit du premier cas réel de « bug » trouvé. Après la guerre, Hopper travaille pour l'industrie, notamment sur l'UNIVAC. Elle reste dans la Marine et prend sa retraite en 1986 avec le grade de contre-amiral. Elle est morte en 1992.

## Ce qu'elle a inventé

En 1952, elle met au point le A-0 sur l'UNIVAC I. Il s'agit d'un système qui assemble un programme à partir de sous-programmes référencés par des numéros, en allant chercher le code correspondant dans une bibliothèque. On le présente souvent comme le premier compilateur, même si le terme avait alors un sens plus étroit qu'aujourd'hui.

Ensuite vient le FLOW-MATIC, au milieu des années 1950, l'un des premiers langages orientés traitement de données à utiliser des instructions proches de l'anglais. Hopper plaidait pour que les gestionnaires, et non les seuls spécialistes des machines, puissent lire un programme. Cette idée a nourri le travail du comité qui a défini COBOL à partir de 1959. Elle a participé à ce travail comme conseillère, et COBOL s'est inspiré de FLOW-MATIC. Elle n'est cependant pas l'auteure unique de COBOL, qui est le résultat d'un travail collectif.

## Ce que ça change pour nous

Hopper a défendu un principe : l'humain écrit ce qu'il veut dire, la machine se charge de la traduction. Tout notre quotidien en dépend. Chaque `docker build`, chaque compilation d'un service Go ou Rust, chaque étape de CI qui transforme du code source en artefact applique cette idée.

Plus largement, elle défend l'automatisation de la tâche répétitive et sujette à l'erreur. Avant les compilateurs, assembler les sous-programmes à la main introduisait des erreurs. C'est le même raisonnement qui pousse aujourd'hui un SRE à remplacer une procédure manuelle par un pipeline : si une personne refait la même séquence dix fois, elle finira par se tromper une fois. Sa réputation de faire bouger les institutions, notamment de proposer des changements sans attendre la permission, est aussi un rappel utile : une pratique établie n'est pas forcément la meilleure.

> [!NOTE]
> L'histoire du papillon est vraie, mais elle est souvent mal racontée. Le mot « bug » désignait déjà un défaut technique depuis le XIXe siècle, et l'équipe du Mark II en riait justement parce que c'était cette fois un vrai insecte. Hopper n'est pas non plus la personne qui a découvert le papillon : elle l'a racontée plus tard, mais la trouvaille revient à son équipe. Enfin, on lit parfois qu'elle a « inventé COBOL » : c'est excessif. Elle a contribué par ses idées et son influence, au sein d'un comité.
