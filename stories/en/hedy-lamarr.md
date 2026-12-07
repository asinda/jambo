---
title: "Hedy Lamarr files a patent for torpedoes that hop between frequencies"
name: "Hedy Lamarr"
years: "1914–2000"
role: "Frequency-hopping patent (1942), a forerunner of spread-spectrum communications"
theme: "reseaux"
excerpt: "A film actress and inventor, Hedy Lamarr filed a patent with the composer George Antheil for a secret communication system based on rapidly changing radio frequencies. The Navy did not use it at the time."
---

## The story

Hedwig Kiesler was born in Vienna in 1914. Having become an actress, she left Europe in the late 1930s and continued her career in Hollywood under the name Hedy Lamarr. She was famous on screen, but she was also interested in technology and tinkered with ideas in her spare time.

In the early 1940s she met the composer George Antheil. Accounts say she had been exposed to armaments questions through her first marriage, and that the war pushed her to look for a way to counter jamming of radio-guided torpedoes: a signal on a single frequency can be spotted and then jammed by the enemy. Together they filed a patent in 1941, granted in August 1942 as US patent 2,292,387, titled "Secret Communication System".

## What she invented

The idea of the patent is this: the transmitter and the receiver change frequency several times a second, following the same sequence, which the enemy does not know. To an observer who does not know the sequence, the signal looks like noise, and jamming a single frequency is no longer enough.

The technical challenge was synchronisation. Antheil, who had experience synchronising mechanical pianos, proposed a mechanism inspired by perforated piano rolls to drive the changes. The patent describes a sequence across 88 frequencies, like the keys of a piano. It is a mechanical system, very far from today's electronic circuits.

The US Navy did not adopt the process at the time. Frequency-hopping systems were developed later, independently, and the technical community eventually rediscovered the patent. Lamarr and Antheil received an Electronic Frontier Foundation award in 1997, very belatedly. She was inducted into the National Inventors Hall of Fame in 2014, posthumously.

## What it changes for us

Frequency hopping is one of the spread-spectrum techniques: you spread a signal over a wide band to make it more resistant to interference, jamming and eavesdropping. Bluetooth uses frequency hopping, and spread-spectrum techniques are present in many wireless technologies.

For an SRE, the interest lies in the logic of robustness: do not depend on a single channel, a single path, a single point. A single link is easy to disrupt; communication spread over several paths, with a shared secret to coordinate, holds up better. You find the same philosophy in redundant network links, multipath, and failover mechanisms.

> [!NOTE]
> It is wrong to say Hedy Lamarr "invented Wi-Fi". Wi-Fi uses modern modulation techniques with no direct link to her patent, which was not the basis for those developments. What is accurate: she and Antheil described in 1942 a frequency-hopping idea that belongs to the same family of techniques used later. The patent was also very early for its time, but was not put into practice then. The value of this story is that of a serious inventor who was long reduced to her image as an actress.
