# Block Hero Typing — Project Notes

Short, living record of decisions, status and next steps. Update every session.

## Decisions (approved 2026-12-12)
- **Stack:** TypeScript + Vite + Three.js. Desktop: Tauri v2 (fallback Electron if WebView2 rendering issues).
- **Hosting:** Vercel Hobby (team `heckman1`, project `block-hero-typing`, linked to GitHub `main` → every push to main deploys production). Domain `typing.heckman.party` via GoDaddy CNAME. Env vars set in Vercel (URL + publishable key). Not Netlify: free plan is 300 credits/mo shared with dogtags sites, 15 credits per production deploy. Vercel Hobby = non-commercial only.
- **Repo:** github.com/kheckman/Block-Hero-Typing
- **Supabase:** shared project **Creeper** (`mqpaicadnirfqxplwuxa`) with the Creeper and Axolotl games. All tables for this game use the prefix `bht_`. Never touch QuestBoard.
- **Accounts:** guest play by default (local save only, nothing sent to the server). Optional account = **username + password** for cloud sync and leaderboards. Installed (Windows) build needs no account unless the player wants online sync.
  - Supabase Auth requires an email, so a username maps to a non-deliverable internal address (e.g. `<username>@players.typing.heckman.party`). Needs "Confirm email" OFF — that is a project-wide setting shared with Creeper/Axolotl (neither currently has auth users). **Pending your confirmation before changing.**
  - No email means no self-service password reset. Options: accept, or add an optional recovery email later.
  - Login username is private. Public leaderboard name is generated (adjective + creature + number). No chat, no free text shown publicly.
- **Difficulty:** activity sets content type (gather = words, craft = sentences, combat = bursts, boss = mixed); player tier sets difficulty within it. Start choice Beginner/Intermediate/Advanced/Expert + optional placement; silent calibration during first minute.
- **Letters & Punctuation Only mode:** chosen at new game, fixed per run, saved as `lettersOnly`. Caps tier at 3 (no numbers/symbols; allowed punctuation ? . , " ' ! : ;). Leaderboards store a `letters_only` flag per entry; board filter: All / Standard / Letters only, with a badge on entries.
- **Targeting:** auto-target nearest ON by default (never switches mid-word); camera follow OFF by default. Off-screen creatures show edge arrows.
- **Completion time:** active time only (focused, unpaused, input within last 60 s). Stored in save. Difficulty locked per ranked run.
- **Points:** base × accuracy² × clamp(netWPM / tierTargetWPM, 0.5, 1.5) × difficulty (1.0 / 1.25 / 1.5 / 2.0). Assisted tasks get a reduced multiplier.
- **Validation:** Postgres SECURITY DEFINER function `bht_submit_run` (matches the Creeper/Axolotl RPC pattern; no Edge Function to deploy); ordered checkpoints, min plausible task times, WPM caps, keystroke-timing sanity, rate limits, flag-and-hide. Scripted human-like input can still pass — not cheat-proof.
- **Audio/art:** free first (CC0 preferred; CC-BY only with in-game credits). Every placeholder labeled `TEMP`. No synthesized beeps as final audio. Nothing purchased without OK.

## Status
- [x] Phase 0: repo initialized; local commit 1c2ff8a (not pushed — push at end of each phase), `.gitignore`, `.env.example`, these notes.
- [x] Phase 1 (in progress): typing engine, adaptive skill model, TEMP word pools, voxel meadow with AO + shadows, type-to-chop demo. Builds clean (`npm run build`).
- [ ] Phase 2: playable slice.
  - [x] Step 1: start menu + difficulty, local save/resume (localStorage, world edits replayed from seed), active-time clock, Tab modes Chop/Mine/Craft, recipes (Timber Pick, Torch ×4, Flint Blade), activity-based prompts.
  - [x] Step 2: day/night (3 min day, 90 s night, active time), campfire camp, Gloomling + Bramblback, ZType-style lock-on combat, damage = weapon × acc² × speed × momentum, HP + gentle knockout, Esc pause, live menu backdrop. Dev: F2 jumps to dusk.
  - [x] Step 3: optional 60 s placement check (climbs tiers; pass = ≥90% acc and ≥80% target WPM) sets difficulty + start tier; 1–3 stars and points per task (kill bonuses), saved.
  - [x] Visual test: procedural block textures, water, swaying grass, player character, particles, fireflies, 3rd-person follow camera (🎥).

- [ ] Phase 3: accounts, cloud save, leaderboards.
  - [x] Migration written: `supabase/migrations/20261213000000_bht_phase3.sql` (bht_profiles, bht_saves, bht_runs, RLS, RPCs). Dry-run in a rolled-back transaction passed; NOT yet applied.
  - [x] Client: supabase-js, username/password account modal, generated public names + opt-in, cloud save (newest wins), run submission each minute, leaderboard modal (points/time × difficulty × All/Standard/Letters), account deletion.
  - [x] Applied `bht_phase3` + `bht_phase3_fix` (NULL flagged bug; explicit table grants — this project does NOT auto-grant Data API privileges, always add grants). `.env.local` written. Confirm email off.
  - [x] Owner end-to-end test passed (account, opt-in, run submit, leaderboard).
- [ ] Phase 4: content + dragon boss.
  - [x] Pathfinding (A*), follow camera + tightness slider, see-through cutout, action menu (Tab, guided mode), walk-then-type, arrow-key retargeting, workbench, Sunroot farming + tree replanting, camp wall + creature wall-breaking, night scaling by difficulty, night crafting/building, camp NPCs (Wren/Brannoc/Pip), quests.
  - [x] Scripted Day-1 tutorial (`runTutorial` in main.ts): type-to-act tree, camera lesson, guided menus, crafting, mining + arrow retarget, no-fail Night 1 (NPC save demo), clock starts Day 2. Nothing counts (points/time/skill) until Day 2. Start-screen 'Skip tutorial' [K]. Saves: `tutorialDone` (old saves = true).
  - [x] Pass 2: New Game/Continue; 'Choose your experience' wizard + one-page settings. Typing modes: `learn` (LEARN_STAGES: tutorial tier → meadow tier, locked; each future area adds a step) or `adaptive` (start tier or placement). `difficulty` is now night-creature difficulty (Gentle/Normal/Hard/Fierce; ids unchanged for leaderboards), ramping per night via `nightPlan()` (count, group size, phrase length, creature HP).
  - [x] Area framework (`game/areas.ts`): per-area generated map + saved edits, Camp-tab travel with fade, a camp (campfire + workbench + own wall) at every area's center, nights happen where you are; farm/saplings meadow-only; learning mode +1 typing step per unlocked area. Dev: F4 toggles forest.
  - [x] Whispering Forest: elderwood (ElderLog/ElderLeaves), berry bushes (Pick → Berry Jam +20 HP), Elderwood Wall (hp 4), Thornsprite night creature (fast, zigzag). Wren gives the 📖 Guide Book (giver 'Guide Book' voices quests outside the meadow). Meadow ends after 'Defeat 15 creatures' (no extra-nights quest).
  - Roadmap (approved): 1 Meadow (home row) · 2 Whispering Forest (top row) · 3 Ember Caverns (bottom row) · 4 Frostpeak Ridge (capitals/punctuation) · 5 Sunken Shore (numbers) · 6 Ashlands (symbols) · 7 Dragon's Roost (all + boss, completion-time board).
  - [ ] Ember Caverns, creature routing, dragon boss. Phase 5: Tauri installer, signing, deploy. Phase 6: final audio/art.

## Plan approved 2026-12-16 (build order)
1. Setup screens for young readers (DONE, testing): Just Learning / Take a Skill Test / Master Typer, Sentences Only checkbox, 4 monster levels, Start/Skip Tutorial, Camera pop-up (Still / Follow / Hero's Eyes "coming soon") with game pictures. Other settings use defaults (still in Esc menu); the tutorial teaches the camera.
2. Stacked inventory (Wood / Seeds / Food totals; hover or count change opens the breakdown).
3. One-way travel (no returning to earlier areas); every camp has a farm with its own crop; seeds only from that area's monsters (first one guaranteed).
4. Nights scale with demonstrated skill x chosen difficulty and days spent in the area. No yield bonus for speed.
5. Knockback on every multi-hit monster. 6. Area boss as each area's final night. 7. Star shop (cosmetics only).
- Also done (2026-12-16, round 2): To-do tab in the action menu (lines are shortcuts), farming moved into the Camp tab, only actions possible in the current area, crops wait to ripen until the harvest lesson can start, no-tutorial players get quest lines as quick messages (no freezes) plus chevrons on Workbench/Pickaxe/Blade, bigger creature arrows (old arrow was stuck top-left by a CSS animation), game starts at the fire.
- Done with step 1 (2026-12-16 feedback): camera tutorial (big centered 🎥 button, then "Keep the camera like this?" Yes/No), still camera eases in/out over the shoulder (also when standing at the fire; wide camp-centered view at night; zooms out while the Tab menu is open), morning to-do checklist, 💧/🧺 icons over crops, hint coaching while building the wall, centered nightfall warning (first one needs ENTER), centered health-bar lesson, stone always 1, particles never pause, no code-like tier-5 text, "Let's" wording, tutorial creatures reach the fire from past the workbench, skip-tutorial starts a true Day 1 (bench/pickaxe quests first; the first creature drops 3 seeds).

## Done 2026-12-17
- Tutorial creatures: first one's gold word stays while Wren explains; Brannoc claims the second ("Leave this one to me!") and finishes it with "HYAH!".
- Farming: 🌱 over the next 3 empty plots while holding seeds; ⏳ countdown over growing crops while farming (big on the plot being worked).
- Walls: Stone only as "Upgrade to Stone" of an existing timber section.
- Fire fuel: 10 wood max, full at dawn → empty at dusk; Add wood (Camp + night Fight tab, 1 wood = 2 fuel, short words); warnings earlier on easier modes; out = no creature markers + dark (Gentle: embers keep markers); gauge by the day timer. Lesson: Day 2 Brannoc explains, Night 2 it runs out on purpose, Brannoc relights, Wren promises to watch it.
- Scripted playtests: harness (Playwright + dev-only window.__bht hook, time ×4, no rendering) with kid7/kid8/teen/adult profiles; lives in the cloud workspace, not the repo.

## Done 2026-12-18 (owner decisions)
- Moving to a new area: only axe, sword(s), Guide Book (and the camp's bench) come along; all supplies reset. One kind of each resource per area.
- Old Axe from Wren in the tutorial (skip: given at start). Each area has its own axe and blade (Forest Axe, Forest Blade); the old axe is half speed on forest trees. Forest creatures +1 HP.
- Stone never runs out: rocks regrow every morning. Berry bushes stay when picked; berries regrow 2 days later. No seeds in the forest.
- Meadow farm = 2 rows of 4, dug from the start; nearest job first; harvest returns exactly 1 seed; creature seed drops stop once the rows can be filled.
- Finished area: choose "Go now" or "Stay a little longer"; staying pauses leaderboard points until you move on (HUD shows "No points here").
- Away from the meadow, all lines come from the Guide Book (no invisible NPCs); meadow-only hints hidden. Forest quests teach only what's new.
- Wall all timber when finished → Brannoc suggests Upgrade to Stone. Word lists filtered for unsafe words/pairings.

## Next up (owner notes 2026-12-18) — items 1–12 DONE 2026-12-18
1. Farm plots: no pre-dug rows; a square turns to farmland only when you plant on it (still the 2 rows of 4).
2. Fire: out during the day → "Make sure you add more fuel before nightfall!"; 0 fuel at the 30 s warning → reminder to add wood; night starts with no fuel → "We can't see! Light the fire!"; while out at night only Fight / Add wood / Back to campfire work, anything else → "We can't see to do that, light the fire!"
3. To-do: "Upgrade the wall" only after Brannoc's tip or after the player upgraded a section on their own.
4. Bug: one crop short of a full farm and no seed comes. Fix (owner): while the rows aren't full, each creature has a 25% chance to drop a seed.
5. Bug: can't fight until back at camp while creatures approach. Fix: typing works from anywhere at night.
6. Still camera: a long walk (≈3.5 s+) from a close-up goes to the overview right away (no staring at the ground).
7. Forest: hide meadow things everywhere (Sunroot/Roast, Sunroot seeds, Seeds stack, meadow actions).
8. Still camera overview: check its view too (forest canopy); try other angles/heights and fade to a clear one.
9. Auto-aim: once locked, stay on that creature until it's defeated (all its phrases); only typing another creature's first letter switches.
10. Guide Book: no transition lines (e.g. "Now that is a wall!"); forest quests only for new things (Forest Axe, berries, Thornsprites) — no blade/wall/chop/pickaxe tutorials.
11. One reminder after a forest night without the Forest Blade, only when you can craft it.
12. One-time crafts (tools): after making it, switch back to the campfire action (no "Already made" line).
13. REWORKED (see 14): Journey between areas (approved, incl. chests + fact signs): straight path meadow→forest, Follow cam (FPV later), 1 typed letter = 1 step of short travel sentences, length ≈ one day + one night sized to typing speed; fallen logs / rocks block the path (chop/mine, no loot; more for better typists); night: still creatures on the path to type away (never attack); 🎁 chests off the path (type the glowing word for stars or a small head start); 🪧 fact signs every ~20% (one-line kid-safe nature facts, read-aloud); arrive straight into the new camp.
14. BUILT, not yet played (owner tests; ask before any Claude playtest): feedback round 2026-12-18
   - Quests count what you already did in this area (per-area totals; Hunt still counts from its start). Skip-tutorial "Plant 3" no longer gets stuck.
   - Mouse-wheel zoom is saved and used for every later still shot (nearest clear distance to it).
   - Trips out of camp pick the target with the shortest walk (through the gate when the wall is up).
   - Journey: one continuous landscape streamed in ahead (no fades): out the meadow gate, meadow blends into forest, worn path straight into the forest camp (saved as forest edits). Every letter moves the hero. Light dims each step; creatures only when fully night, 2.4× size, beside the path, word in the main typing box. Chest word shows small under the walking words; Tab swaps them (first chest: arrow + pulsing Tab). Signs face the walker with scribbles; the fact slides in at the screen side.
   - Learn mode: travel words drill the newest row (top-row-only words at tier 1; bottom-row words at tier 2).
   - Read-aloud off (VOICE_ON=false in src/ui/voice.ts; clips kept).
   - Thornsprite zigzag tip now comes right after the 30 s nightfall warning in the forest.
   - Forest menus: no Timber Wall / Upgrade to Stone; campfire wording; Berry Jam heal to-do.
   - Fixes after first play: creature kept facing the old camp after land streamed in (now always faces the hero) and never finished dying (mobs got dt=0). Each letter = half a square; trip length (96–448 rows) still sized to typing speed. Journey progress bar at top (day→night colours). Chests rebuilt: plank body, iron bands, hinged lid, glowing gold latch, sparkle + glow.
- Forest teaching (owner): on arrival the Guide Book says what's different (tall tough trees, berry bushes, stronger creatures) and suggests better tools; upgrades (Forest Axe, Pickaxe, Forest Blade) are To-do items; only new mechanics get lessons (berries); Thornsprites stay the forest goal.

## Next up (approved 2026-12-16; items above are done)
- Tutorial monsters: first creature's gold word stays while Wren explains; Brannoc claims the second as it walks in, then "HYAH!".
- Farming: 🌱 over the next 3 empty plots (only while holding seeds); big countdown on the plot being worked, small rings on others (water/harvest/plant).
- Walls: build Timber only; "Upgrade to Stone" action; drop the Elderwood Wall.
- Fire fuel: holds 10 wood, full at dawn → empty at dusk; Add wood (Camp tab + night Fight tab), short words, 2 fuel per word; NPC warns (earlier on easier modes); out = no creature markers + darker; picture gauge by the day timer; Gentle never goes fully out (embers keep markers). Day 2 lesson: NPC adds wood, Night 2 it runs out on purpose, NPC relights and promises to keep an eye on it.
- Idea backlog: read-aloud (af_heart) for every tutorial line + "Read to me" setting.

## Audio
- Read-aloud voice: Kokoro TTS (Apache-2.0 weights, hexgrad/Kokoro-82M), voice af_heart, via kokoro-onnx (MIT). Clips are pre-generated (public/voice/*.mp3) from content/voice-lines.json with scripts/gen-voice.py; nothing of the model ships. Keep the Apache-2.0 credit in the game credits. Final audio, not a placeholder.
- Still camera rules (owner, to limit motion sickness — don't break these):
  1. A shot changes only by a short fade, or a small re-aim of at most ~15° (camera position stays put).
  2. No view stays on screen for less than ~2 s; skip in-between views (e.g. overview flash between jobs).
  3. Re-aims are timed to finish exactly as the hero arrives — never crawl on afterwards.
  4. No turning while working; nearby next jobs get a small re-aim; anything bigger is a fade.
  5. Fade when the hero is about to leave the frame. Mouse-wheel zoom moves straight in/out (no slide).
  6. Tab menu and pause freeze the camera. Night: wide, camp-centered view. Follow cam: ≥30% zoom-out at night.
- Camera pictures: public/cams/{still,follow,pov}.jpg, captured in dev with F6 (vite.config.ts dev-only endpoint). The POV picture is a mock-up until that camera exists.

## Research
- `docs/research/research-pack-1.md` (Gemini, unverified draft). Checks still owed before relying on:
  - Incompetech "$30/track" is cited to a code-signing page — wrong source; verify at incompetech.com.
  - Azure "Artifact Signing" rename and $9.99/mo — verify on Microsoft Learn at Phase 5.
  - COPPA dates (amended rule published 2025-04-22, compliance 2026-04-22) — matches the Federal Register citation; you review (not legal advice).
  - Nitro Type details come from a fan wiki — treat as low confidence.

## Privacy flags for owner review (not legal advice)
- Server-side account IDs and IP addresses are persistent identifiers under COPPA; rely on "support for internal operations" only if used solely for saves/auth/security. Guests send nothing.
- UK Children's Code applies if likely accessed by UK under-18s: high-privacy defaults, no nudges toward sharing.
- Need: privacy policy page, data retention policy (e.g. delete inactive accounts after N months), written security notes.

## Gemini handoffs
- Owner's Gemini options: Auto, Everyday help (4 Hydrogen), Deeper analysis (4 Neon), Code & complex work (4 Carbon, locked); thinking Low/Medium/High.
- Research → Deeper analysis + High. Bulk content → Everyday help + Low. Always demand strict JSON (Gemini added JS code to pack 1).

## Env vars
Copy `.env.example` → `.env.local` and paste the Supabase URL and publishable key there yourself. Never paste secrets in chat. `.env.local` is git-ignored.

## Next steps
1. Owner runs the prototype on Windows (see README run steps) and reports feel/look.
2. Phase 2 build.
3. Content: `content/words.json` is live (cleaned from Gemini's `words-pack-1.json`; 60 off-limits tier-1 words removed).
