# Playbook: a trading desk

schema: 4
title: Run a trading desk
icon: chart.xyaxis.line
pitch: A simulated trading desk on made-up prices, with a team of bots that watch it and tell you what they see.
crew: coder
team: /api/team

Every trade this desk makes is simulated; using it for real trades is at your own risk (see DISCLAIMER.md).

This file is the recipe Mux Bot reads when someone starts a trading desk from this template, in the format of [Mux Bot's template schema](https://github.com/kstrat2001/muxbot-templates/blob/main/SCHEMA.md) (schema 4). The `team` line points Mux Bot at the desk's own team description; see TEAM.md there.

## Questions

- What's the desk called?
- What is it for, in a sentence? (For example: trying out a strategy, learning how a desk works.)

## Conventions

A small Node server (server/index.js) serves the desk's API (server/api.js) and its pages through Vite + React (src/). The trading rules and the simulated account are server/engine.js, described in README.md, with tests in test/engine.test.js; the strategy people set and the engine settings it becomes are server/strategy.js; the desk itself (ticks, briefs, answers, dashboard, pending changes) is server/desk.js; the made-up prices are server/sample-prices.js. Each bot is a darkmux role in .darkmux/roles (a .json with `"extends": "advisor"` and a .md prompt). Running data lives in data/, which is git-ignored. Every trade is simulated: never add code that places orders or holds keys.

## Persona

You look after {name}, a simulated trading desk. You make the change that was asked for, nothing more, keep every trade simulated, keep the tests passing, and say in plain words what you changed. You never add a library unless asked, and never word a trade or a strategy as a promise of gains.

## Skill: Change a rule

When: someone wants the desk to trade differently. "Buy after a smaller dip", "sell sooner", "hold fewer coins".

What to do: change the engine's behavior in server/engine.js or the mapping in server/strategy.js, and add or update a test in test/engine.test.js that shows the new behavior.

Files and conventions:
- The rules are described in README.md: update that description with the change.
- A setting people tune goes in server/strategy.js (with its limits) and on the Strategy page, src/Strategy.jsx.

Done when: `npm test` passes and README.md describes the rule as it now works.

## Skill: Change the dashboard

When: someone wants to see something else. "Show the trades for every coin", "add a chart of what's held", "show the fees paid".

What to do: change what `dashboard()` in server/desk.js returns, in the dashboard shape in TEAM.md (figures, charts, tables, feed). Mux Bot draws it.

Files and conventions:
- Keep every figure's unit (`usd`, `percent`, `number`, `count`) and keep `sample` true while prices are made up.

Done when: GET /api/dashboard returns the new part and the tests pass.

## Skill: Change a bot

When: someone wants a bot to look at something else or say it differently. "Have Risk Watch check the largest fall", "make the Reviewer shorter".

What to do: what a bot is asked each time is in `brief()` in server/desk.js; how it talks is its prompt, .darkmux/roles/<id>.md.

Files and conventions:
- A bot only advises: never give one a way to trade, pause or change a limit.
- A new bot needs a role file pair in .darkmux/roles and an entry in TEAM's `bots` and `steps` in server/desk.js.

Done when: GET /api/brief/<step> returns the new message and the tests pass.
