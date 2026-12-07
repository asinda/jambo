---
title: "Radia Perlman writes a poem to explain how to avoid network loops"
name: "Radia Perlman"
years: "born 1951"
role: "Spanning tree protocol: loop-free Ethernet networks"
theme: "reseaux"
excerpt: "In 1985, at DEC, Radia Perlman designed the spanning tree algorithm, which lets Ethernet segments be joined with redundant links without causing a broadcast storm. She turned it into a poem, the Algorhyme."
---

## The story

Radia Perlman studied at MIT, where she trained in computer science and mathematics, and worked among other things on the Logo language with children. She then joined Digital Equipment Corporation (DEC), where she worked on network protocols.

In the early 1980s, DEC was developing Ethernet bridges, devices that connect local network segments. The problem was this: to be reliable, you want redundant links between those bridges. But as soon as a loop exists, a broadcast message circulates forever and multiplies until it saturates the whole network. By her own account, she found the algorithm in a short time and then amused herself by writing a poem to explain it. She published the algorithm in a 1985 paper.

## What she invented

The spanning tree protocol works like this: the bridges elect a root among themselves, based on an identifier. Each bridge then computes the best path to that root and disables the ports that would create a loop. The result is a tree covering the whole network, with no cycle. If a link fails, the bridges recompute the tree and reactivate a backup path. It is all distributed: no bridge knows the full topology, they only exchange small messages.

The poem is called "Algorhyme" and parodies "Trees" by Joyce Kilmer. It begins "I think that I shall never see / A graph more lovely than a tree" and explains in a few lines that the tree guarantees connectivity without loops. The protocol was later standardised in IEEE 802.1D and is still present in today's switches, with faster versions (RSTP, MSTP).

## What it changes for us

In a data center, an SRE meets spanning tree as soon as they handle layer 2 switches. An accidental loop, say a cable plugged into the wrong place, can flatten a network in seconds, because an Ethernet frame carries no time-to-live counter that would make it disappear. Perlman's algorithm is what prevents that incident, and studying it explains real outages: broadcast storms, slow reconvergence, blocked ports.

It is also a lesson in distributed system design: an algorithm with no central coordinator, which converges to a consistent state from local information and repairs itself. The trade-off is well known: blocked ports are unused capacity, which led to later protocols such as TRILL, of which she is also one of the authors, and to architectures that avoid large layer 2 domains.

> [!NOTE]
> She is sometimes called "the mother of the Internet". She does not like that title, and it is misleading: the Internet is the work of very many people, and spanning tree concerns layer 2 (Ethernet), not IP routing. She also worked on other subjects, such as link-state routing and security. Perlman's achievements are large enough to do without a nickname.
