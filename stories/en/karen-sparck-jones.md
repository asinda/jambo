---
title: "Karen Spärck Jones realises that rare words matter more than common ones"
name: "Karen Spärck Jones"
years: "1935–2007"
role: "Inverse document frequency (IDF) weighting for information retrieval"
theme: "recherche"
excerpt: "In 1972, Karen Spärck Jones proposed giving more weight to terms that appear in few documents. That idea, IDF, is still at the heart of search engines."
---

## The story

Karen Spärck Jones was born in 1935 in England. She studied at Cambridge and took an early interest in language: her thesis, defended in 1964, was on synonymy and semantic classification. She spent most of her career at the University of Cambridge, working on natural language processing and information retrieval. She died in 2007.

At the time, finding relevant documents in a large collection was an open problem. The first methods counted the words shared between the question and the document. But not all words have the same value, and that is where she came in. In 1972 she published, in the *Journal of Documentation*, the paper "A statistical interpretation of term specificity and its application in retrieval".

## What she invented

Her idea is simple. A word like "the" or "of" appears in nearly every document: it says nothing about the subject. A word like "spanning" or "etcd" appears in only a few: if it is in the query, it is very informative. She therefore proposed weighting each term by the inverse of the number of documents that contain it: inverse document frequency, or IDF. The rarer a term is in the collection, the more it weighs.

Combined with the frequency of the term within a document (TF, which counts how many times it appears), this weighting gives the famous TF-IDF: a document is more relevant the more often it contains the query terms, especially if they are rare across the collection. She later continued this work with Stephen Robertson on probabilistic models of relevance, which led to the BM25 family of ranking functions.

## What it changes for us

The search engines we operate, such as OpenSearch and Elasticsearch, are built on Lucene, whose default ranking is BM25 in recent versions. When you search for an error across millions of log lines, it is this weighting that brings "connection refused to postgres-primary" ahead of "request completed".

For an SRE, IDF is also a reading reflex: in a stream of alerts or logs, what is frequent is noise, what is rare is signal. That is the principle behind alert deduplication, log clustering and anomaly detection. Understanding how ranking works also helps tune an index: analyzers, stop words, boosted fields.

> [!NOTE]
> The name "TF-IDF" does not come from her alone: term frequency was already used in the work of Gerard Salton and others. Her contribution is IDF and its statistical interpretation. Originally it was an intuition backed by experimental results; firmer theoretical justifications came later, from several authors. Karen Spärck Jones also campaigned strongly for the place of women in computing, and an award bearing her name now recognises research in her field.
