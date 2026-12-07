---
title: "Ada Lovelace écrit le premier programme pour une machine qui n'existe pas"
name: "Ada Lovelace"
years: "1815–1852"
role: "Premier algorithme publié destiné à une machine à calculer"
theme: "origines"
excerpt: "En 1843, Ada Lovelace ajoute à la traduction d'un article des notes trois fois plus longues que l'original. Dans l'une d'elles, elle décrit pas à pas le calcul de nombres de Bernoulli sur une machine que personne n'a jamais construite."
---

## L'histoire

Augusta Ada Byron naît en décembre 1815, fille du poète Lord Byron et d'Annabella Milbanke. Sa mère, passionnée de mathématiques, lui fait donner une solide éducation scientifique. Devenue Ada King, puis comtesse de Lovelace par mariage, elle fréquente les cercles savants de Londres et y rencontre Charles Babbage, qui travaille sur sa « machine analytique », une calculatrice mécanique conçue pour être programmable.

En 1842, l'ingénieur italien Luigi Menabrea publie en français un article décrivant cette machine, à partir d'une conférence donnée par Babbage à Turin. Ada Lovelace le traduit en anglais. La traduction paraît en 1843 dans les *Scientific Memoirs*, accompagnée de sept notes signées des initiales « A.A.L. ». Ces notes, de A à G, sont environ trois fois plus longues que l'article lui-même.

La machine analytique n'a jamais été construite. Faute de financement et à cause de la difficulté de fabrication des pièces, elle est restée à l'état de plans. Ada Lovelace est morte en novembre 1852, à 36 ans, sans avoir vu fonctionner la moindre machine de ce type.

## Ce qu'elle a inventé

La Note G contient le plus célèbre de ses apports : un tableau détaillé qui décrit, opération par opération, le calcul des nombres de Bernoulli sur la machine analytique. On y trouve déjà des notions qui nous sont familières : une séquence d'instructions, des variables stockées dans des registres, et une boucle, c'est-à-dire la répétition d'un groupe d'opérations. C'est généralement considéré comme le premier programme publié destiné à une machine à calculer.

Mais l'apport conceptuel compte autant que le tableau. Dans ses notes, Ada Lovelace distingue nettement la machine de ce qu'on lui fait faire. Elle observe que la machine manipule des symboles selon des règles, et que ces symboles ne représentent pas forcément des nombres. Elle évoque la possibilité d'appliquer la machine à d'autres objets, par exemple la composition musicale, si les relations entre sons pouvaient être exprimées en règles. Elle précise aussi que la machine n'a pas la prétention de créer quoi que ce soit : elle exécute ce que nous savons lui ordonner.

## Ce que ça change pour nous

Le geste fondateur de Lovelace, c'est la séparation entre la machine et l'algorithme. Un même matériel peut faire des choses très différentes selon la suite d'instructions qu'on lui donne. Toute notre pratique repose là-dessus : l'infrastructure d'un côté, la logique qui la pilote de l'autre.

En SRE, on retrouve cette idée partout. Quand on décrit un déploiement dans un fichier versionné (Terraform, Ansible, un manifeste Kubernetes), on sépare ce qu'on veut obtenir de la machine qui l'exécute. Les serveurs deviennent interchangeables, la description reste. Son insistance sur la rigueur de la description (chaque étape doit être explicite, la machine ne devine rien) est aussi la meilleure définition d'un bon runbook automatisé : si une étape est ambiguë pour un humain pressé à trois heures du matin, elle le sera plus encore pour un script.

> [!NOTE]
> Le récit de la « première programmeuse » mérite des nuances. Babbage avait lui-même rédigé des programmes pour sa machine avant 1843, et l'étendue exacte de la part de chacun dans la Note G est discutée par les historiens. Un tableau de la Note G contient par ailleurs une erreur relevée par des analyses ultérieures. Ce qui est solide, c'est que les Notes sont bien d'elle, qu'elles dépassent largement la traduction, et que la vision de la machine comme manipulatrice de symboles généraux est la sienne. Enfin, le langage de programmation Ada, créé pour le département de la Défense américain, porte son nom en hommage, mais elle n'a évidemment pas connu l'informatique moderne.
