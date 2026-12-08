<h1 align="center">PoE2 Craft Advisor</h1>

<p align="center"><strong>A crafting advisor for Path of Exile 2 equipment and tablets</strong></p>

<p align="center">
  <a href="skills/poe2-craft-advisor/SKILL.md"><img src="https://img.shields.io/badge/Agent-Skill-48576a" alt="Agent Skill"></a>
  <a href="skills/poe2-craft-advisor/references/updates.md"><img src="https://img.shields.io/badge/PoE2-0.5.0_baseline-8a632e" alt="PoE2 data baseline 0.5.0"></a>
  <a href="skills/poe2-craft-advisor/package.json"><img src="https://img.shields.io/badge/Node.js-24.x-417e38" alt="Node.js 24.x"></a>
</p>

<p align="center"><a href="README.md" lang="zh-CN">简体中文</a> · <strong>English</strong>　|　<a href="#quick-start">Quick start</a> · <a href="skills/poe2-craft-advisor/references/commands.md">Command reference (Chinese)</a></p>

## Overview

PoE2 Craft Advisor is built on the [POE2HTC](https://github.com/Dboire9/POE2_HTC) crafting engine, which calculates mod probabilities and searches for crafting routes. Paste an item from the game into your agent and tell it your target mods and budget. The advisor reads the existing mods and uses your league’s prices to compare possible next steps and their expected costs.

- **Equipment crafting** — Look up available mods and tiers at a given item level. Start from a normal base or an existing item and compare the odds of each step, expected currency costs, and the chance of finishing within budget.
- **Tablet crafting** — Compare strategies for a target combination of mods, see what further rolls could cost, and decide when to stop.
- **Item valuation** — Estimate your break-even price and use comparable listings or recorded sales from the same league to judge whether another craft is worthwhile. Costs are expressed in Exalted Orb equivalents.

## Quick start

Install Git and Node.js 24 (version 24.19.0 or later in the 24.x series).

1. Copy the entire [poe2-craft-advisor](skills/poe2-craft-advisor/) directory into your agent’s skills directory. If you use a skill installer, select that subdirectory as the source.
2. Run `npm run setup` inside the installed skill directory to download the pinned engine. Mod lookups and single-step probability calculations then work offline.
3. Ask your agent a crafting question. For example:

   > What are the odds of rolling T1 fire resistance on an item level 82 normal ring with one regular Orb of Transmutation?

With the 0.5.0 data, the chance is about **0.64%**. To analyze an existing item, press `Ctrl+C` over it in the game and paste the item text into the conversation. Include your trade league on the international realm when asking about prices.

## Command-line example

You can also run the same calculation directly. From the repository root, run:

```sh
cd skills/poe2-craft-advisor
npm run setup
```

Save this request as a UTF-8 file named `request.json` in the current directory:

```json
{
  "action": "probability",
  "version": "0.5.0",
  "base": "Rings",
  "level": 82,
  "currency": "transmute",
  "targets": [{ "mod": "Rings/FireResistance", "tier": "T1" }]
}
```

```sh
node scripts/advisor.mjs request.json
```

The `total` field is approximately `0.00638549`, the probability for the single craft above. Game data and market prices update independently. When comparing results across leagues, check the game data version, trade league, and price sample date. See the [data update guide (Chinese)](skills/poe2-craft-advisor/references/updates.md).

## Development

After setting up the engine, install the development dependencies and run the checks from the skill directory:

```sh
npm ci
npm run typecheck
npm test
```
