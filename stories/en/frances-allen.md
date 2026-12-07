---
title: "Frances Allen teaches compilers to make code faster"
name: "Frances Allen"
years: "1932–2020"
role: "Theoretical foundations of code optimization in compilers"
theme: "langages"
excerpt: "At IBM, Frances Allen formalised how a compiler analyses a program to speed it up without changing its result. In 2006 she became the first woman to receive the Turing Award."
---

## The story

Frances Elizabeth Allen was born in 1932 in New York State. She became a mathematics teacher, then earned a master's degree at the University of Michigan. In 1957 she joined IBM, intending to stay only long enough to pay off her student debts. She stayed for more than forty years.

Her first assignment was teaching the Fortran language to the company's researchers. She then moved on to compilers, worked on several IBM projects (including Stretch, a supercomputer) and collaborated for a long time with John Cocke. She became an IBM Fellow in 1989, the first woman to receive that distinction. In 2006 she received the Turing Award, the highest honour in computing. She was the first woman to receive it, forty years after its creation. She died in 2020.

## What she invented

A compiler translates readable code into machine instructions. But code translated as is tends to be slow. Optimization means producing equivalent code, one that gives exactly the same result, but faster or leaner. To do this safely, you have to understand what the program really does.

Allen's papers, notably on control flow analysis (1970) and data flow analysis (1976, with Cocke), laid the foundations of that understanding. Control flow represents a program as a graph: blocks of instructions connected by the possible execution paths. Data flow tracks where each value is computed and used. With these two representations, the compiler can prove that a transformation is safe: hoisting an invariant computation out of a loop, removing code that serves no purpose, reusing a value already computed.

She also worked on analysing parallelism: how to automatically detect the parts of a program that can run simultaneously, a goal of the PTRAN project at IBM.

## What it changes for us

When we turn on `-O2` in a compiler, or build with LLVM or GCC, we benefit from ideas that come from this work. Control flow graphs and data flow analysis are standard tools in every modern compiler, but also in static analysers and security tools, which use them to find dead code or dangerous paths.

For an SRE, the practical lesson is twofold. First, a program does not have the structure you think it has: by representing a system as a graph and following the data, you discover what really depends on what. It is the same approach as service dependency maps. Second, optimization is legitimate only if it preserves behaviour. Before "saving time" on a critical path, Allen's question applies: can we prove the result is the same?

> [!NOTE]
> The Turing Award was created in 1966 and was only given to a woman in 2006: that figure says more about the field than about its laureates. Allen herself often stressed collective work and the need to bring more women into the field. Her contributions are also less familiar to the public than famous languages, because compilers are invisible when they work well. She remains widely cited by specialists.
