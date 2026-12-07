---
title: "Grace Hopper teaches computers to translate from human"
name: "Grace Hopper"
years: "1906–1992"
role: "First compiler (A-0) and a near-English language (FLOW-MATIC)"
theme: "langages"
excerpt: "A mathematician and US Navy officer, Grace Hopper argued from 1952 that a program could be written in a readable language and then translated automatically into machine code."
---

## The story

Grace Murray Hopper was born in 1906 in New York. She earned a mathematics PhD at Yale in 1934 and taught at Vassar. During the Second World War she joined the US Navy Reserve and was assigned to Harvard, where she worked with Howard Aiken on the Mark I, an electromechanical calculator, and then on the Mark II.

That is where the best-known anecdote took place: on 9 September 1947, the Mark II operators found a moth stuck in a relay. It was taped into the logbook, with a note that it was the first actual case of a bug being found. After the war, Hopper worked in industry, notably on the UNIVAC. She stayed in the Navy and retired in 1986 with the rank of rear admiral. She died in 1992.

## What she invented

In 1952 she developed the A-0 on the UNIVAC I. It is a system that assembles a program from subroutines referenced by numbers, fetching the corresponding code from a library. It is often presented as the first compiler, although the term had a narrower meaning then than it does today.

Then came FLOW-MATIC, in the mid-1950s, one of the first data-processing languages to use instructions close to English. Hopper argued that managers, not just machine specialists, should be able to read a program. That idea fed into the committee work that defined COBOL from 1959. She took part as an advisor, and COBOL drew on FLOW-MATIC. She is not, however, the sole author of COBOL, which was a collective effort.

## What it changes for us

Hopper defended a principle: the human writes what they mean, the machine handles the translation. Our daily work depends on it. Every `docker build`, every compilation of a Go or Rust service, every CI step that turns source code into an artifact applies this idea.

More broadly, she argues for automating the repetitive, error-prone task. Before compilers, assembling subroutines by hand introduced mistakes. It is the same reasoning that leads an SRE today to replace a manual procedure with a pipeline: if a person repeats the same sequence ten times, they will eventually get it wrong once. Her reputation for moving institutions, notably for proposing changes without waiting for permission, is also a useful reminder: an established practice is not necessarily the best one.

> [!NOTE]
> The moth story is true, but it is often told wrongly. The word "bug" had already meant a technical fault since the nineteenth century, and the Mark II team joked about it precisely because this time it was a real insect. Nor did Hopper herself find the moth: she told the story later, but the discovery belongs to her team. Finally, you sometimes read that she "invented COBOL": that is overstated. She contributed through her ideas and influence, within a committee.
