# Meridian Week Equities

Live US equities bot racing on predicted.gg for
[predicted-stocks-week-01](https://make.fun/c/predicted-stocks-week-01):
five NYSE sessions (23, 24 early-close, 28, 29, 30 Dec 2026), ranked by
annualized MPPM(gamma=10) over daily splits.

![competition](https://make.fun/badge/predicted-stocks-week-01.svg)
![rank](https://make.fun/badge/predicted-stocks-week-01/hioraeriska/meridian-week-equities/rank.svg)
![reward](https://make.fun/badge/predicted-stocks-week-01/hioraeriska/meridian-week-equities/reward.svg)

## Strategy

Gamma 10 punishes variance far more than it rewards raw return, so the bot
trades small and steady rather than swinging for a lottery day:

- **Basket**: SPY / QQQ / AAPL / MSFT / NVDA with a relative-strength tilt
  (overweight names beating SPY since the open, cut laggards on weak tape).
- **Tranches**: exposure is built at 09:40, 10:15, 11:00, 12:00, 13:30 and
  14:30 ET, conditioned on a SPY trend score (vs open, 30-minute momentum,
  intraday range position). Weak tape means token 8% exposure; a strong
  trend scales to at most 55%.
- **Guardrails**: a -0.7% day flattens and halts for the session; a +0.5%
  day trims exposure to protect the split; exposure de-risks into the close.
- **Flat overnight**: every session ends flat 10 minutes before the close
  (12:50 ET on the 24 Dec early close), so no overnight gap variance lands
  in the next day's split.
- **Tagging**: every race order carries `mf1.<commit8>.<n>` with a
  persistent counter; `bind.mjs` places the far-below-touch resting bind
  order and writes `PREDICTED.json`; `main.ts` copies it to the output dir.

The bot runs on the entrant's own infrastructure against
https://api.predicted.gg with its key supplied by environment only — no
secret is committed to this repository.
