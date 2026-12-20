# 赤い AKAI — a cheerful duel to the dismemberment

Toon-shaded three.js samurai duel. There are no health bars: each body part takes a few hits, then it's cut off, broken or pinned.

## Run

```
npm install
node server.js
```

The server prints a `Same Wi-Fi` address (for example `http://192.168.1.20:3000`). Everyone on the network opens it in a browser.

On Windows, allow Node.js through the firewall on **Private networks** the first time, or other machines can't connect.

## Using the Vercel page

The Vercel site is just a copy of the page: bot mode works there, but rooms always
run on the **host's computer** over Wi-Fi (a website can't run the room server, and
an https page isn't allowed to connect to a LAN address directly).

1. The host runs `node server.js`. It prints a `Same Wi-Fi: http://192.168.x.x:3000` address.
2. On the Vercel page, everyone types that IP into **Host's Wi-Fi IP** and presses
   Duel/War/Join. The page switches to the host's `http://…:3000` copy, keeping your
   name, weapon and room code. Then press the button again there.

Or just open the printed `http://…:3000` address directly.

## Modes

| Mode | Players | How to start |
|---|---|---|
| Practice vs Bot | 1 + bot | Pick the bot's weapon (or Random) and its difficulty (Easy, Medium or Hard), then press **Start Practice**. |
| LAN Duel | 2 | One player presses **Create Duel Room** and shares the 4-letter code. The other types it and presses **Join Room**. The duel starts as soon as both are in. |
| LAN War | up to 8 | One player presses **Create War Room** and shares the code. Players join, and the host presses **Start Battle**. Players alternate between the Red army (armored samurai) and the Blue army (straw-hat ronin). With **Fill empty slots with bots**, the host's machine runs bots to make 4 vs 4. The last army standing wins the round. |

- **Pause (Esc or the ❚❚ button):** freezes practice games, and freezes duels for both players. In war, it only opens the menu and the battle keeps going.
- **Scenery:** Sakura Courtyard, Winter Shrine, Bamboo Dusk or Maple Temple. In LAN rooms, the room creator's choice is used.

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
| WASD | Move. You always face your locked target. |
| Tab | Switch target (war). |
| Esc | Pause / menu. |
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

`server.js` serves the game, hands out 4-letter room codes, and relays messages inside each room. Each client is authoritative over its own warrior, and the host also runs the war bots. When a hit lands, the defender's client decides the outcome and sends the result to the other client. Arrows are simulated on both clients and resolved by the target's client.
