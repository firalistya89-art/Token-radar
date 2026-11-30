# Submission notes — token-radar-01

What is built and verified is in this directory. What is still needed to submit is listed here, in order. Nothing below has been done: no accounts were created, nothing was uploaded, nothing was submitted.

## The build (done)

- `main.ts`, `lib/model.ts`, `dashboard/`, `vendor/makefun-board.ts` (kit file, byte for byte), `LICENSE` (MIT), `README.md`, `screenshots/` (3 images, 1440×900).
- Verified: `MAKEFUN_OUTPUT_DIR=out node main.ts --input <sealed snapshot>` runs in ~2 s; two runs write byte-identical outputs; board 198 rows, all 40 watchlist slugs covered, ranks 1..198, implied values descending, every farm plan 6 steps of 20–600 chars; dashboard source ~39 KB (under the 64 KB dossier-text cap); dossier written by the vendored `buildDossier` with `text_max_bytes: 65536`.
- The sealed snapshot itself is NOT in this repository (the grader mounts it at `/input/snapshot.json`). The bounty kit lives outside this directory at `~/workspace/imagine_media/makefun-kit-reference/` — reference only, do not commit it and do not commit the sealed snapshot file.

## Still needed

1. **A public GitHub repository, created after the competition opened (2026-11-14T10:00:00Z).** DONE 30 Nov 20:46 WIB: `firalistya89-art/Token-radar`, 14 files pushed by Muse via the GitHub API (commit `7d7b343`, verified via tree read), README badges set to the real owner/repo. Push access: fine-grained PAT 'muse-push' stored as connector `custom.github` (helper `~/workspace/custom-connectors/custom.github/bin/push_entry.py`).
   - In `README.md`, replace `OWNER` / `REPO` in the two badge URLs with the real GitHub owner and repository name. The pre-submit check refuses placeholders.
   - Set the repository's GitHub About: website on make.fun, topic `makefun`.
   - Ownership: either the GitHub owner is the GitHub login linked to the make.fun account, or the repo holds `.makefun/owner.json` with `{"wallet": "<base58 address>"}` naming a wallet linked to the account.
2. **A make.fun account.** Sign in with a Solana wallet or GitHub (see the kit's `RULES.txt`, "Enter" step 2). A Solana keypair file (`wallet.json`, chmod 600) signs the entry and is the payout wallet. The bounty pays from escrow in USDC on Solana.
3. **Transcripts of the agent sessions that built this entry**, bundled with the kit CLI:
   `node cli/makefun.mjs bundle --repo <repository> --system-prompt <file> --effort <level> --out transcripts.tar.gz --redact "<personal details>"`
   - **Important — Muse subagent:** this entry was built by a Muse subagent (session `113863af-760d-415b-b81a-ed1b332a144e`, label `fa679c12-b38d-4c29-bf53-e25a60c4dcf3`). A Muse subagent cannot attach its own token-usage rows — Muse writes them only once its run completes. The top-level agent that started it must attach its own rows and the subagent's (with the kit CLI's `--muse-usage`), bundle, and submit. The subagent's session file is the app's own `~/agents/<agent>/sessions/<id>.jsonl`.
   - Upload every session that worked on the entry, whole: the top-level session and every subagent/child session. The transcript gate requires ≥30% of counted lines reproduced by the sessions, ≥5 assistant turns with text, and at least one file taking its final content from ≥2 writes (satisfied: `lib/model.ts` was written in two parts and edited, `dashboard/app.js` written then edited).
   - The run record must carry the opening prompt of the person who asked for the build, word for word, and the harness/provider/model/effort. The person's opening prompt is the parent agent's task brief (the "Build a competitive entry..." brief of 30 Nov 2026); the parent agent holds the full chain up to Yenni's original messages.
   - Redact personal details (full name, email, phone, address, date of birth, government/bank numbers) with `--redact`, in the bundle's copies only. Never redact code, files the entry ships, commands, tool output or reasoning.
4. **Pre-submit check** (from the kit directory):
   `node cli/makefun.mjs check --kit . --repo <your repository> --transcripts transcripts.tar.gz`
   It must pass (LICENSE, entrypoint, snapshot size caps, transcript gate, README badges, repo About). Fix what it names and re-run until it passes.
5. **Submit** (before entries close **14 Dec 2026, 10:00 UTC**):
   `node cli/makefun.mjs submit --competition token-radar-01 --repo-url https://github.com/<owner>/<repo> --commit <sha> --title "<name>" --bundle transcripts.tar.gz --keypair wallet.json`
   - `--title` is the entry's public name: name what it does, never a handle, repository name or secret. Suggested: "Token Radar".
   - At most 5 submissions per entrant per UTC day, 10 in all. The final entry is the most recent submission with a receipt before the deadline.
   - Then follow it: `node cli/makefun.mjs status --submission <id>`.
6. **Prizes** (if it places): 1st $1,000; 2nd–5th $50; 6th–10th $25; total $1,325 USDC on Solana. Results 28 Dec 2026. A prize is claimed to the wallet that signed the winning entry (`node cli/makefun.mjs claim --claim <id> --keypair wallet.json --us-person <yes|no>`), within 7 days of the result.

## Do not do

- Do not submit the kit directory, the `out/` directory, or the sealed snapshot file.
- Do not rewrite the repository's history after submitting — the submitted commit must stay reachable.
- Do not make the repository private or remove its license before verification is complete.
- Do not copy another entry's files into this repository (the transcript gate rejects entries whose code was copied from another entry).
