---
title: "Karen Spärck Jones comprend que les mots rares comptent plus que les mots courants"
name: "Karen Spärck Jones"
years: "1935–2007"
role: "Pondération par fréquence inverse de document (IDF) pour la recherche d'information"
theme: "recherche"
excerpt: "En 1972, Karen Spärck Jones propose de donner plus de poids aux termes qui apparaissent dans peu de documents. Cette idée, l'IDF, se trouve encore au cœur des moteurs de recherche."
---

## L'histoire

Karen Spärck Jones naît en 1935 en Angleterre. Elle étudie à Cambridge et s'intéresse très tôt au langage : sa thèse, soutenue en 1964, porte sur la synonymie et la classification sémantique. Elle passe l'essentiel de sa carrière à l'université de Cambridge, où elle travaille sur le traitement automatique des langues et la recherche d'information. Elle est morte en 2007.

À l'époque, retrouver des documents pertinents dans une grande collection est un problème ouvert. Les premières méthodes comptent les mots communs entre la question et le document. Mais tous les mots n'ont pas la même valeur, et c'est là qu'elle intervient. Elle publie en 1972, dans le *Journal of Documentation*, l'article « A statistical interpretation of term specificity and its application in retrieval ».

## Ce qu'elle a inventé

Son idée est simple. Un mot comme « le » ou « de » apparaît dans presque tous les documents : il ne dit rien sur le sujet. Un mot comme « spanning » ou « etcd » n'apparaît que dans quelques-uns : s'il figure dans la requête, il est très informatif. Elle propose donc de pondérer chaque terme selon l'inverse du nombre de documents qui le contiennent : c'est la fréquence inverse de document, ou IDF. Plus un terme est rare dans la collection, plus il pèse.

Combinée à la fréquence du terme dans un document (le TF, qui compte combien de fois il apparaît), cette pondération donne le célèbre TF-IDF : un document est d'autant plus pertinent qu'il contient souvent les termes de la requête, surtout s'ils sont rares dans l'ensemble. Elle a ensuite poursuivi ce travail avec Stephen Robertson, sur des modèles probabilistes de la pertinence, qui ont conduit à la famille de fonctions de classement BM25.

## Ce que ça change pour nous

Les moteurs de recherche que nous exploitons, comme OpenSearch et Elasticsearch, reposent sur Lucene, dont le classement par défaut est BM25 dans les versions récentes. Quand on cherche une erreur dans des millions de lignes de logs, c'est cette pondération qui fait remonter le message « connection refused to postgres-primary » avant « request completed ».

Pour un SRE, l'IDF est aussi un réflexe de lecture : dans un flot d'alertes ou de logs, ce qui est fréquent est du bruit, ce qui est rare est un signal. C'est le principe derrière la déduplication d'alertes, le regroupement de logs et la détection d'anomalies. Comprendre le fonctionnement du classement aide aussi à régler un index : analyseurs, mots vides, champs mis en avant.

> [!NOTE]
> Le nom « TF-IDF » ne vient pas d'elle seule : la fréquence de terme était déjà utilisée dans les travaux de Gerard Salton et d'autres. Sa contribution est l'IDF et son interprétation statistique. À l'origine, c'était d'ailleurs une intuition appuyée sur des résultats expérimentaux ; des justifications théoriques plus solides sont venues ensuite, de plusieurs auteurs. Karen Spärck Jones s'est aussi beaucoup engagée pour la place des femmes en informatique, et un prix portant son nom récompense aujourd'hui des travaux de recherche dans son domaine.
