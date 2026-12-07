---
title: "Barbara Liskov states the rule that lets you swap one component for another"
name: "Barbara Liskov"
years: "born 1939"
role: "Data abstraction (CLU), the Liskov substitution principle, 2008 Turing Award"
theme: "langages"
excerpt: "With the CLU language and then the principle that bears her name, Barbara Liskov defined what a component must honour so that it can be substituted for another without breaking the rest of the program."
---

## The story

Barbara Liskov, born in 1939 in California, studied mathematics and then computer science at Stanford, where she earned a PhD in 1968, among the first women in the United States to do so in the field. She then became a professor at MIT.

In the 1970s, structured programming had pushed back some of the mess, but programs remained hard to evolve: anyone could touch anyone else's data. With her team, Liskov designed the CLU language, which introduced ideas that became central: abstract data types, iterators, exception handling, parameterized types. Later she worked on distributed systems and fault tolerance. She received the Turing Award in 2008.

## What she invented

Data abstraction means separating what a type allows you to do (its interface) from how it is built (its implementation). Users of a list or a stack do not need to know how it is stored, and the author can change that storage without breaking anyone. CLU made this idea concrete and checkable in a language.

In 1987, in a talk on data abstraction and hierarchies, she stated the idea that would become the Liskov substitution principle, later formalised with Jeannette Wing in a 1994 paper. Simplified version: if S is a subtype of T, you must be able to use an object of type S wherever an object of type T is expected, without the program behaving incorrectly. Matching signatures is therefore not enough: the promised behaviour must be honoured.

She also contributed to state machine replication, notably with Viewstamped Replication (with Brian Oki, 1988), an approach to distributed consensus that predates the algorithms we use today.

## What it changes for us

Liskov's principle underlies everything we call an interface contract. A versioned API, a service contract, a replaceable container image, a cache implementation behind a common interface: the promise is that you can replace one component with another without clients noticing. When a new "compatible" service breaks clients in production, it is often because the signature was respected but not the behaviour: latencies, response ordering, error codes, consistency guarantees.

For an SRE, it is also a lens for backward compatibility, semantic versioning and progressive rollouts: to run a canary, the new version has to be substitutable for the old one.

> [!NOTE]
> The Liskov principle is the "L" in the SOLID acronym, popularised by Robert C. Martin, but the original statement is about behaviour, not just types. The classic example of a square inheriting from a rectangle shows the trap: the signatures agree, the behaviour does not. Liskov herself is known for stressing that she mostly sought to make programs easier to understand and to modify.
