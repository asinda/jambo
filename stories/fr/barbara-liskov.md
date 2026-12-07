---
title: "Barbara Liskov formule la règle qui garantit qu'on peut remplacer un composant par un autre"
name: "Barbara Liskov"
years: "née en 1939"
role: "Abstraction de données (CLU), principe de substitution de Liskov, prix Turing 2008"
theme: "langages"
excerpt: "Avec le langage CLU puis le principe qui porte son nom, Barbara Liskov a défini ce qu'un composant doit respecter pour qu'on puisse le substituer à un autre sans casser le reste du programme."
---

## L'histoire

Barbara Liskov, née en 1939 en Californie, étudie les mathématiques puis l'informatique à Stanford, où elle obtient un doctorat en 1968, parmi les premières femmes aux États-Unis à y parvenir dans ce domaine. Elle devient ensuite professeure au MIT.

Dans les années 1970, la programmation structurée a fait reculer certains désordres, mais les programmes restent difficiles à faire évoluer : tout le monde peut toucher aux données de tout le monde. Avec son équipe, Liskov conçoit le langage CLU, qui introduit des idées devenues centrales : types abstraits de données, itérateurs, gestion des exceptions, types paramétrés. Plus tard, elle travaille sur les systèmes distribués et la tolérance aux pannes. Elle reçoit le prix Turing en 2008.

## Ce qu'elle a inventé

L'abstraction de données consiste à séparer ce qu'un type permet de faire (son interface) de la manière dont il est réalisé (son implémentation). Les utilisateurs d'une liste ou d'une pile n'ont pas besoin de savoir comment elle est stockée, et l'auteur peut changer ce stockage sans casser personne. CLU a rendu cette idée concrète et vérifiable dans un langage.

En 1987, dans un discours sur l'abstraction de données et les hiérarchies, elle énonce l'idée qui deviendra le principe de substitution de Liskov, formalisé ensuite avec Jeannette Wing dans un article de 1994. Version simplifiée : si S est un sous-type de T, on doit pouvoir utiliser un objet de type S partout où l'on attend un objet de type T, sans que le programme ne se comporte de façon incorrecte. Il ne suffit donc pas que les signatures correspondent : le comportement promis doit être respecté.

Elle a aussi contribué à la réplication de machines à états, notamment avec la *Viewstamped Replication* (avec Brian Oki, 1988), une approche du consensus distribué qui précède les algorithmes que nous utilisons aujourd'hui.

## Ce que ça change pour nous

Le principe de Liskov est le fondement de tout ce qu'on appelle contrat d'interface. Une API versionnée, un contrat de service, une image de conteneur remplaçable, une implémentation d'un cache derrière une même interface : la promesse est qu'on peut remplacer un composant par un autre sans que les clients le remarquent. Quand un nouveau service « compatible » casse les clients en production, c'est souvent parce que la signature était respectée mais pas le comportement : délais, ordre des réponses, codes d'erreur, garanties de cohérence.

Pour un SRE, c'est aussi une grille de lecture pour la compatibilité ascendante, le versionnement sémantique et les déploiements progressifs : pour faire un canari, il faut que la nouvelle version soit substituable à l'ancienne.

> [!NOTE]
> Le principe de Liskov est la lettre « L » de l'acronyme SOLID, popularisé par Robert C. Martin, mais l'énoncé original porte sur le comportement, pas seulement sur les types. L'exemple classique du carré qui hérite du rectangle montre le piège : les signatures s'accordent, le comportement non. Liskov elle-même est connue pour insister sur le fait qu'elle a surtout cherché à rendre les programmes plus faciles à comprendre et à modifier.
