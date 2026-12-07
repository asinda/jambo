---
title: "Radia Perlman écrit un poème pour expliquer comment éviter les boucles réseau"
name: "Radia Perlman"
years: "née en 1951"
role: "Protocole spanning tree : des réseaux Ethernet sans boucle"
theme: "reseaux"
excerpt: "En 1985, chez DEC, Radia Perlman conçoit l'algorithme du spanning tree, qui permet de relier des segments Ethernet avec des liens redondants sans provoquer de tempête de diffusion. Elle en tire un poème, l'Algorhyme."
---

## L'histoire

Radia Perlman étudie au MIT, où elle se forme à l'informatique et aux mathématiques, et travaille notamment sur le langage Logo avec des enfants. Elle rejoint ensuite l'entreprise Digital Equipment Corporation (DEC), où elle travaille sur les protocoles réseau.

Au début des années 1980, DEC développe des ponts Ethernet, des équipements qui relient des segments de réseau local. Le problème est le suivant : pour être fiable, on voudrait des liens redondants entre ces ponts. Mais dès qu'une boucle existe, un message de diffusion tourne indéfiniment et se multiplie, jusqu'à saturer tout le réseau. Selon son propre récit, elle trouve l'algorithme en peu de temps et s'amuse ensuite à écrire un poème pour l'expliquer. Elle publie l'algorithme dans un article de 1985.

## Ce qu'elle a inventé

Le protocole spanning tree fonctionne ainsi : les ponts élisent entre eux une racine, selon un identifiant. Chaque pont calcule ensuite le meilleur chemin vers cette racine, et désactive les ports qui créeraient une boucle. Le résultat est un arbre qui couvre tout le réseau, sans cycle. Si un lien tombe, les ponts recalculent l'arbre et réactivent un chemin de secours. Le tout est distribué : aucun pont ne connaît la topologie complète, ils échangent seulement de petits messages.

Le poème s'appelle « Algorhyme » et parodie « Trees » de Joyce Kilmer. Il commence par « I think that I shall never see / A graph more lovely than a tree » et explique en quelques vers que l'arbre garantit une connexion sans boucle. Le protocole a ensuite été standardisé dans la norme IEEE 802.1D et reste présent dans les commutateurs actuels, avec des versions plus rapides (RSTP, MSTP).

## Ce que ça change pour nous

Dans un datacenter, un SRE rencontre le spanning tree dès qu'il manipule des commutateurs de niveau 2. Une boucle accidentelle, par exemple un câble branché au mauvais endroit, peut mettre à plat un réseau en quelques secondes, parce qu'une trame Ethernet ne porte pas de compteur de durée de vie qui la ferait disparaître. L'algorithme de Perlman est ce qui empêche cet incident, et l'étudier explique des pannes réelles : tempêtes de diffusion, reconvergence lente, ports bloqués.

C'est aussi une leçon de conception de systèmes distribués : un algorithme sans coordinateur central, qui converge vers un état cohérent à partir d'informations locales et qui se répare tout seul. La contrepartie est connue : les ports bloqués représentent de la capacité inutilisée, ce qui a conduit à des protocoles ultérieurs, comme TRILL, dont elle est aussi une des auteures, et à des architectures sans niveau 2 étendu.

> [!NOTE]
> On la surnomme parfois « la mère de l'Internet ». Elle n'apprécie pas ce titre, et il est trompeur : Internet est le fruit de très nombreuses personnes, et le spanning tree concerne le niveau 2 (Ethernet), pas le routage IP. Elle a par ailleurs travaillé sur d'autres sujets, comme le routage à état de liens et la sécurité. Le mérite de Perlman est assez grand pour se passer d'un surnom.
