---
title: "Ada Lovelace writes the first program for a machine that does not exist"
name: "Ada Lovelace"
years: "1815–1852"
role: "First published algorithm intended for a calculating machine"
theme: "origines"
excerpt: "In 1843, Ada Lovelace adds notes to a translated article that run three times longer than the original. In one of them, she lays out step by step how to compute Bernoulli numbers on a machine nobody ever built."
---

## The story

Augusta Ada Byron was born in December 1815, the daughter of the poet Lord Byron and Annabella Milbanke. Her mother, who loved mathematics, made sure she received a solid scientific education. Later Ada King, then Countess of Lovelace through marriage, she moved in London's learned circles and met Charles Babbage, who was working on his "Analytical Engine", a mechanical calculator designed to be programmable.

In 1842, the Italian engineer Luigi Menabrea published an article in French describing the machine, based on a lecture Babbage had given in Turin. Ada Lovelace translated it into English. The translation appeared in 1843 in *Scientific Memoirs*, along with seven notes signed with the initials "A.A.L.". These notes, labelled A to G, are roughly three times longer than the article itself.

The Analytical Engine was never built. Lack of funding and the difficulty of manufacturing its parts kept it on paper. Ada Lovelace died in November 1852, aged 36, without ever seeing a working machine of this kind.

## What she invented

Note G contains her best-known contribution: a detailed table describing, operation by operation, how to compute Bernoulli numbers on the Analytical Engine. It already contains ideas we know well: a sequence of instructions, variables held in registers, and a loop, meaning the repetition of a group of operations. It is generally considered the first published program intended for a calculating machine.

The conceptual contribution matters as much as the table. In her notes, Ada Lovelace clearly separates the machine from what it is asked to do. She observes that the machine manipulates symbols according to rules, and that those symbols need not represent numbers. She raises the possibility of applying the machine to other subjects, such as musical composition, if the relations between sounds could be expressed as rules. She also states that the machine does not claim to originate anything: it carries out what we know how to order it to do.

## What it changes for us

Lovelace's founding move is the separation between the machine and the algorithm. The same hardware can do very different things depending on the sequence of instructions it is given. All of our practice rests on this: infrastructure on one side, the logic that drives it on the other.

In SRE, the idea shows up everywhere. When we describe a deployment in a versioned file (Terraform, Ansible, a Kubernetes manifest), we separate what we want from the machine that carries it out. Servers become interchangeable; the description remains. Her insistence on rigorous description (every step explicit, the machine guesses nothing) is also the best definition of a good automated runbook: if a step is ambiguous to a human in a hurry at three in the morning, it will be even more so for a script.

> [!NOTE]
> The "first programmer" story deserves some nuance. Babbage had himself written programs for his machine before 1843, and historians debate how much of Note G is hers and how much is his. A table in Note G also contains an error that later analyses have pointed out. What is solid is that the Notes are hers, that they go far beyond a translation, and that the vision of the machine as a manipulator of general symbols is hers. Finally, the Ada programming language, created for the US Department of Defense, is named in her honour, but she obviously knew nothing of modern computing.
