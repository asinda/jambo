---
title: "Margaret Hamilton and the 1201 and 1202 alarms on the way down to the Moon"
name: "Margaret Hamilton"
years: "born 1936"
role: "Led Apollo's onboard software and priority-based scheduling"
theme: "fiabilite"
excerpt: "In July 1969, the Apollo 11 computer showed alarms the astronauts did not know, mid-descent. The software designed at MIT under Margaret Hamilton nonetheless kept doing the essential work."
---

## The story

Margaret Hamilton, born in 1936, first worked at MIT on weather prediction projects, then joined the MIT Instrumentation Laboratory, which designed the guidance system for the Apollo program. There she led the division responsible for the onboard software. The programs were written for the Apollo Guidance Computer, a machine whose memory and power are tiny by today's standards.

On 20 July 1969, during the Apollo 11 lunar module's descent, the computer displayed program alarms numbered 1202, then 1201. The astronauts had not seen them in that form in simulation. In Houston, the control team had to decide quickly whether the descent would continue. The guidance officer, Steve Bales, backed by his colleagues, gave the go: the computer kept running what was needed for the landing. Hamilton was not in the control room, but the architecture that made that decision possible was her team's.

## What she invented

These alarms indicated that the computer was overloaded: computing tasks were piling up faster than it could process them, because of spurious data coming from a radar. The software had been designed for this situation. Each task had a priority. When resources ran short, the system restarted cleanly, dropped the least important tasks and kept the vital ones, such as guiding the descent. The computer therefore carried on with the essentials while secondary tasks were shed.

Hamilton also insisted on error detection and on allowing for human error. By her account, her young daughter once accidentally launched, in a simulator, a program that was not meant to be run in flight, wiping navigation data. She proposed protecting the software against that case; the idea was judged unnecessary, since astronauts were trained not to do that. During Apollo 8, an error of the same kind did occur. She also helped popularise the expression "software engineering", to have programming recognised as an engineering discipline. She received the Presidential Medal of Freedom in 2016.

## What it changes for us

Hamilton put into practice what SREs call graceful degradation: when a system is overloaded, it is better to lose secondary functions than to lose everything. Priority queues, load shedding, rate limits, error budgets and degraded modes in our services follow the same idea. Decisions about what is essential must be made before the incident, not during it.

She also shows the importance of making alarms readable and planning for human error: a good system assumes the operator will make a mistake one day.

> [!NOTE]
> Apollo's software is not the work of one person: hundreds of people worked on it, and Hamilton led part of that effort. The expression "software engineering" existed before her, notably at NATO conferences in 1968; she helped popularise it rather than invent it. The famous photo of her standing next to a stack of listings does show the guidance software code, but it is a staged picture, not a feat of individual typing.
