# Trading desk (a Mux Bot template)

> [!WARNING]
> **Simulated only. Using this for real trades is entirely at your own risk.**
> This desk trades made-up coins on made-up prices with made-up money, and has no code to place a real order. If you change it, or any copy of it, to read real prices or place real orders, that is your decision and your responsibility alone, and you can lose everything you put in. Nothing here is financial advice. Read the [disclaimer](DISCLAIMER.md) before you use it. MIT licensed, with no warranty: see [LICENSE](LICENSE).

A simulated trading desk you start from [Mux Bot](https://github.com/kstrat2001/muxbot). Its own code trades made-up coins on made-up prices with made-up money, and a team of bots (Market Analyst, Risk Watch and the Reviewer) watches it through darkmux and tells you what they see. The bots only advise: the rules below make every trade.

The desk is a normal project: ask its bot to change a rule, a chart or what a bot is asked, and see it in the preview.

## How it fits together

- **This project** runs the rules, keeps the simulated account, writes each bot's brief and the dashboard's data, and serves its pages: the desk, the strategy, and what the bots are told. Its API follows [TEAM.md](https://github.com/kstrat2001/muxbot-templates/blob/main/TEAM.md).
- **darkmux** runs each bot as a role from `.darkmux/roles`, with the permissions of the role it extends (`advisor`: no tools, no network). The bots need a darkmux that has the `advisor` role and project roles; until then the desk's rules still run and its pages work, but the bots don't answer.
- **Mux Bot** runs the schedule, draws the dashboard, and asks for your Approve before a strategy or prompt change takes effect.

## The rules

Coin prices often overshoot and bounce back. The desk buys a little when a coin is below its recent average, buys more if it keeps falling, and sells once it rebounds above the average price paid. It takes many small gains and carries the risk of a long fall. Nothing here shows that it works.

1. **Look.** At each hour's close, update each coin's moving average and its recent daily range.
2. **Choose coins.** Of the coins that trade enough, prefer the ones that move most, up to a set number at once.
3. **First buy.** A small resting order a set distance below the average.
4. **Later buys.** Once the price is a set step below the average paid, wait for a small turn upward, then buy. The step is wider when the coin moves more and when more is held.
5. **Sell** at a set gain above the average paid, after fees and funding. Optionally let it run and sell on a small turn downward.
6. **Caps** per coin and for the account, checked again when an order fills.
7. **Stuck positions.** Near its cap and still falling, a small part is sold at a loss, within a daily allowance.
8. **Loss limit.** At a set fall from its highest value the desk stops buying, then holds or closes everything.
9. **Pause.** No new buys; rules 5, 7 and 8 go on.

How an hour is simulated: an order is decided at one bar's close and can fill only on a later bar; a resting order fills only when the price passes through it; when a bar could have hit both the loss limit and a gain, the loss counts; fees apply both ways, slippage to every order at the market price, and funding to what's held; an account worth nothing stays at zero.

## Running it

Mux Bot starts it for you. By hand: `npm ci`, then `npm run dev`, and open the address it prints. `npm test` runs the tests. The desk keeps its data in `data/`.

## License

MIT. See [LICENSE](LICENSE).
