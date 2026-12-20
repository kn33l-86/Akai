# 赤い AKAI — a cheerful duel to the dismemberment

Toon-shaded three.js samurai duel. There are no health bars: each body part takes a few hits, then it's cut off, broken or pinned.

## Run

```
npm install
node server.js
```

The server prints a `Same Wi-Fi` address (for example `http://192.168.1.20:3000`). Both players open it, pick a weapon and press **Duel over LAN**. To play solo, press **Practice vs Ronin Bot**. The bot picks a random weapon.

On Windows, allow Node.js through the firewall on **Private networks** the first time, or the other machine can't connect.

## Weapons

| Weapon | Reach | Speed | Power | On a destroyed limb |
|---|---|---|---|---|
| Katana 刀 | 2.55 m | normal | ×1.0 | cuts it off |
| Yari 槍 (spear) | 3.35 m | slightly slow | ×0.8 | cuts it off |
| Ōgama 大鎌 (great scythe) | 2.95 m | slow | ×1.45 | cuts it off, and often carries on into the next part |
| Yumi 弓 (longbow) | ranged | about 0.85 s to fully draw | up to 2.8 per arrow | pins it (arrow stays stuck in the body) |
| Bare Hands 拳 | 1.5 m | very fast | ×0.42 | breaks it (limb hangs limp) |

What happens when you lose a limb:

- **Weapon hand cut off or crippled:** your weapon drops and you draw your wakizashi. If you lose that too, you fight with your fists.
- **Bow:** you need both arms. Lose either one and you switch to the wakizashi.
- **Two-handed weapons with one arm:** still usable, but slower and weaker.

## Controls

| Input | Action |
|---|---|
| LMB drag | Strike. The stroke is raycast against the rival, so where you draw is what you hit. Faster strokes hit harder. |
| LMB hold/release (Yumi) | Draw the bow, then loose an arrow at the cursor. A fuller draw hits harder. Arrows can miss if the target moves. |
| RMB hold | Guard. The mouse in the top, middle or bottom third of the screen guards high, mid or low. The right line parries melee (the attacker staggers) or deflects arrows. |
| WASD | Move. You always face your rival. |
| Space | Sidestep. Dodges the hit if your timing is right. |

## Body

| Part | HP | At 0 HP |
|---|---|---|
| Head | 2.5 | You die: decapitated, knocked out, or shot through the head |
| Torso | 6 | You die. A strong cutting blow (power 2.5 or more) cleaves you in two |
| Each arm | 3 | Cut off, broken or pinned |
| Each leg | 3.5 | One leg gone: you kneel. Both gone: you crawl |

- Each severed limb bleeds 0.1 torso HP per second.
- Damaged limbs slow your swings and movement.

## Netcode

`server.js` serves the game and relays messages between two players. Each client is authoritative over its own body. When a hit lands, the defender's client decides the outcome and sends the result to the other client. Arrows are simulated on both clients and resolved by the target's client.
