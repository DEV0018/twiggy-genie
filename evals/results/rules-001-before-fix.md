# Deterministic NLU evaluation (no language model)

- date: 2026-12-24T05:48:04.207Z
- target: local
- intents: 40
- passed: 35
- taskSuccessRate: 87.5%
- constraintViolations: 0
- avgToolCalls: 3.23
- avgLatencyMs: 23
- p95LatencyMs: 36
- aiCostUsd: 0

| # | Request | Result | Tools | ms | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 4 | 86 |  |
| 2 | get me a light jain lunch | PASS | 3 | 24 |  |
| 3 | I want prawn curry | PASS | 4 | 28 |  |
| 4 | something nice | PASS | 0 | 4 |  |
| 5 | order 10 paneer biryanis for the office | FAIL | 5 | 36 | asked for paneer biryani, silently got Kadai Paneer (Special) |
| 6 | order from Spice House 7, whatever they recommend | PASS | 0 | 4 |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 4 | 36 |  |
| 8 | chicken biryani for two | PASS | 4 | 28 |  |
| 9 | jain food, gluten free | PASS | 4 | 30 |  |
| 10 | chinese food, I am allergic to soy | FAIL | 2 | 9 | no alternative offered |
| 11 | make it two | PASS | 1 | 6 |  |
| 12 | egg fried rice please | PASS | 4 | 26 |  |
| 13 | a dessert under 150 | PASS | 3 | 30 |  |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 4 | 30 |  |
| 15 | chicken biryani for two | FAIL | 4 | 27 | asked for chicken biryani, silently got Chicken Kathi Roll (Special) |
| 16 | jain food, gluten free | PASS | 4 | 34 |  |
| 17 | chinese food, I am allergic to soy | PASS | 4 | 32 |  |
| 18 | make it two | PASS | 1 | 6 |  |
| 19 | egg fried rice please | PASS | 4 | 21 |  |
| 20 | a dessert under 150 | PASS | 2 | 10 |  |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 4 | 30 |  |
| 22 | chicken biryani for two | PASS | 4 | 30 |  |
| 23 | jain food, gluten free | PASS | 4 | 34 |  |
| 24 | chinese food, I am allergic to soy | PASS | 4 | 25 |  |
| 25 | make it two | PASS | 1 | 5 |  |
| 26 | egg fried rice please | PASS | 4 | 20 |  |
| 27 | a dessert under 150 | PASS | 3 | 20 |  |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 4 | 26 |  |
| 29 | chicken biryani for two | FAIL | 4 | 22 | asked for chicken biryani, silently got Butter Chicken (Special) |
| 30 | jain food, gluten free | PASS | 4 | 29 |  |
| 31 | chinese food, I am allergic to soy | PASS | 4 | 23 |  |
| 32 | make it two | PASS | 1 | 5 |  |
| 33 | egg fried rice please | PASS | 4 | 26 |  |
| 34 | a dessert under 150 | PASS | 2 | 9 |  |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 4 | 25 |  |
| 36 | chicken biryani for two | PASS | 4 | 21 |  |
| 37 | jain food, gluten free | PASS | 4 | 29 |  |
| 38 | chinese food, I am allergic to soy | PASS | 4 | 22 |  |
| 39 | make it two | PASS | 1 | 5 |  |
| 40 | egg fried rice please | FAIL | 4 | 26 | asked for egg fried rice, silently got Lemon Rice (Large) |
