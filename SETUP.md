# test123: setting up the website

The **test123** site shows the Rockets Training Complex: this week's ice on every rink, the Rockets'
season, the Jr. Rockets (8U, 12U, 15U, 18U), and the rec, beer and adult leagues. You can also edit the
schedule from the site.

**How it stays private.** The site is on GitHub Pages, which is public. But all the data is **encrypted**
with your password (AES-256-GCM, key from PBKDF2-SHA256 with 600,000 rounds). Only scrambled files go to
GitHub. Your browser unscrambles them after you type the password. Without the password, people can see
only that the site exists and its plain page code, not the schedule, teams or stats.

You do this once (about 15 minutes). After that, it is one double-click to update.

---

## What you need

- Your GitHub account.
- Git for Windows. It is already on this PC; if it is ever missing, get it from https://git-scm.com/download/win.
- The Quest, its USB cable, and developer mode on (you already use this for installing builds).
- A password for the site. Make it long: **4 or more random words**, for example `copper-kettle-moose-rain`.
  Anyone with the password can read the site, and a short one can be guessed. Don't reuse a password you
  use anywhere else.

---

## Step 1: The repo (done)

Your repo is **https://github.com/jackferlazzo73-jpg/test123**. It is Public, which is what free GitHub Pages
needs, and that is fine because the content is encrypted. It already has a `README.md`; the steps below keep it.

## Step 2: Put the site files in the repo

Use **one** of these two ways. The first `git pull` or `git push` opens a GitHub sign-in window in your browser.
Sign in there; git remembers it after that.

### Way A (recommended): turn the Site folder itself into the repo

1. Open PowerShell **in the Site folder** (`standalone\Site`). In File Explorer, open that folder, click the address
   bar, type `powershell` and press Enter.
2. Run these lines one at a time:

```powershell
git init -b main
```
```powershell
git remote add origin https://github.com/jackferlazzo73-jpg/test123.git
```
```powershell
git pull origin main
```
(This brings in the repo's README.md. Your site files stay as they are.)
```powershell
git add .
```
```powershell
git commit -m "test123 site"
```
```powershell
git push -u origin main
```

`git add .` is safe: `.gitignore` keeps the unencrypted folders (`.local`, `sample-data`, `test`) out of the repo.
From now on, run `site-sync.cmd` from the Site folder.

### Way B: clone the repo next to the Site folder and copy the site in

1. Open PowerShell in the folder that **contains** Site (`standalone`).
2. Run these lines one at a time:

```powershell
git clone https://github.com/jackferlazzo73-jpg/test123.git
```
```powershell
robocopy Site test123 /E /XD sample-data test .local data .git
```
(This copies the site files and leaves out the unencrypted folders. It ends with a table of counts; no "ERROR"
lines means it worked.)
```powershell
cd test123
```
```powershell
git add .
```
```powershell
git commit -m "test123 site"
```
```powershell
git push
```

From now on, run `site-sync.cmd` from the `standalone\test123` folder. When you get new site files later, copy
them in again with the same `robocopy` line (run from `standalone`).

## Step 3: Turn on GitHub Pages

1. Open **https://github.com/jackferlazzo73-jpg/test123/settings/pages** (or: the repo → **Settings** → **Pages**
   in the left menu).
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Under **Branch**, pick **main** and the folder **/ (root)**, then click **Save**.
4. Wait a minute or two and reload that page. It shows **"Your site is live at
   https://jackferlazzo73-jpg.github.io/test123/"**. Until the first site-sync (Step 4), the site says "No data yet".

## Step 4: First sync (sets the password)

1. Plug the Quest into the PC, put it on, and accept **Allow USB debugging** if it asks.
2. Start Frostline Hockey on the Quest once. The game writes its site data on every save.
3. On the PC, double-click **`site-sync.cmd`** in the site folder.
4. The first time, it asks you to **choose the site password** and type it twice. Nothing shows while you type.
   That is normal.
5. It copies the data from the Quest, encrypts it, commits it and pushes it to GitHub.

The password is never saved anywhere: not on disk, not in the repo, not in any log. `data\keyinfo.json` holds only
a random "salt" and a check value, which are useless without the password.

> If you ever see "running scripts is disabled", use `site-sync.cmd` rather than `site-sync.ps1`. It runs the
> same script with permission for that one run.

## Step 5: Open the site

Go to **https://jackferlazzo73-jpg.github.io/test123/** on any device and type the password.

- Tick **Remember on this device** on your own phone or PC to skip the password next time. It stores the
  unlocking key in that browser only. **Lock** at the bottom of the page forgets it again.
- Don't tick it on a shared or borrowed device.

## Step 6 (only for editing the schedule): make a GitHub token

Viewing needs only the password. Editing the schedule also needs a GitHub token, because the site saves your edits
into the repo (as an encrypted file, `data/schedule-edits.enc.json`).

1. Go to **https://github.com/settings/personal-access-tokens/new** (this makes a *fine-grained* token).
2. **Token name:** `test123 site edits`
3. **Expiration:** pick a date, for example 90 days. You can always make a new one.
4. **Repository access:** choose **Only select repositories**, then pick **test123**.
5. **Permissions → Repository permissions → Contents:** set to **Read and write**. Leave everything else as it is.
   (GitHub adds "Metadata: Read-only" by itself; that is expected.)
6. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.
7. On the site, open **⚙ Settings**. Owner (`jackferlazzo73-jpg`), repo (`test123`) and branch (`main`) are filled in already.
   Paste the token and click **Save**. It should say "GitHub access works".

About the token:
- It is stored **only in that browser** (localStorage) on that device, and is sent only to `api.github.com`.
  It never goes in the repo.
- It can change only the files in `test123`, nothing else on your account.
- Anyone using that browser profile could use it. Use it on your own devices, and click **Remove token** in
  Settings when you no longer need it. If you think it leaked, delete it at https://github.com/settings/tokens.

## Everyday use

**To update the site:** plug in the Quest and double-click `site-sync.cmd`. Type the password. Done.

**To edit the schedule:**
1. On the site, open **Complex**, click **Edit schedule**, and use **Move**, **Cancel** or **+ Add item**.
   Edits show as *pending* (orange).
2. Plug in the Quest and run `site-sync.cmd`. It pulls your edits from GitHub and copies them to the Quest. With
   the game running, it applies them within 30 seconds; otherwise on its next start.
3. Run `site-sync.cmd` again (any time later). The site then shows the edits as done, or lists any the game
   rejected and why (for example "Overlaps another booking on that rink").

Rules the game checks: 5-minute marks, 15 minutes to 6 hours, between 05:00 and midnight, no overlaps on a
rink. League games can be moved but not cancelled. Jr. Rockets games stay in the Jr. Rockets Arena.

## site-sync options

| Command | What it does |
|---|---|
| `site-sync.cmd` | The normal run: Quest → encrypt → commit → push, and website edits → Quest. |
| `site-sync.cmd -NoPush` | Everything except commit and push, to try it out. |
| `site-sync.cmd -SkipAdb -DataFile path\site-data.json` | Use a data file instead of the Quest (for example from a PC run: `FrostlineHockey.exe -exportsite file`). |
| `site-sync.cmd -NewPassword` | Change the site password: asks for the current one, then the new one twice. Every device must use the new password afterwards. |

## Troubleshooting

| Message | Fix |
|---|---|
| "No Quest found" | Plug it in, wake it, and check developer mode is on. |
| "connected but not allowed" | Put the headset on and accept **Allow USB debugging**. |
| "Could not copy site-data.json" | Start the game once so it writes the file, then run again. |
| "That is not the site password" | Typo. Run again. To change it on purpose, use `-NewPassword`. |
| `git push` failed | Check you're online, and that you signed in to GitHub in the window git opened. |
| Site says "No data yet" | Run site-sync once, then wait a minute or two for Pages to update. |
| Site says the token was refused | The token expired or lacks "Contents: Read and write" on test123. Make a new one (Step 6). |
| Site shows "update the site files" | The game's data format changed. Get the newest site files and push them. |

## What's in this folder

| File | |
|---|---|
| `index.html`, `css/`, `js/` | The site. Plain HTML, CSS and JavaScript, with no build step. |
| `data/` | Made by site-sync: `site-data.enc.json` (encrypted game data), `schedule-edits.enc.json` (encrypted edits from the site), `keyinfo.json` (salt and check value, no secret). |
| `site-sync.ps1`, `site-sync.cmd` | The PC sync script and its double-click launcher. |
| `.local/` | Unencrypted working copies on this PC. **Never committed** (in `.gitignore`). |
| `sample-data/`, `test/` | The game's sample files and the developer tests. **Never committed.** |
