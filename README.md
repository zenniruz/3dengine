# Rigflow · 3dengine

A browser-based character rigging and animation editor. Open a character, fit a skeleton, correct its skin weights, pose its limbs, position props before connecting them to bones, and download an animated GLB. The starting project is **Atlas-01**, an original, procedurally built robot you can edit immediately.

**Hosting on a small server?** Go to [Deploy to Ubuntu on EC2 (4 GB RAM, 20 GB disk)](#deploy-to-ubuntu-on-ec2-4-gb-ram-20-gb-disk). The server only serves static files. It does not receive character uploads, calculate weights, or render frames.

## Run locally

Use Node.js **22.12+** (Node 22 or 24 LTS recommended), npm, and a current browser with WebGL 2 and hardware acceleration. A desktop and a mouse are recommended for precision. Narrow screens have panel buttons at the bottom of the viewport.

```bash
# If you don't have a checkout yet, get the branch containing the editor.
git clone --branch arena/88ee395d-3dengine --single-branch https://github.com/zenniruz/3dengine.git
cd 3dengine
npm ci
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173/`). The development server binds all interfaces for remote development; use a trusted network. Do not expose Vite as a production service. To run only on your own computer, use `npm run dev -- --host 127.0.0.1`.

To update an existing single-branch development checkout, **export your work first**. Stop Vite (`Ctrl+C`) and run the following from the `3dengine` directory. If Git cannot fast-forward, check the local history and changes before proceeding.

```bash
git pull --ff-only origin arena/88ee395d-3dengine
npm ci
npm run dev
```

```bash
npm test                 # TypeScript domain tests, no browser required
npm run build            # Type-check and build the static site in dist/
npm run preview          # Test that build locally, normally port 4173
```

For end-to-end checks on a development computer, stop any process using port 4173, then run:

```bash
npx playwright install chromium         # one-time browser install
npm run test:browser                    # builds, starts a temporary preview, runs tests, stops it
```

On a new Linux development machine you may need `npx playwright install --with-deps chromium` instead. An existing Chromium binary can be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. The tests exercise the editor in Chromium, including the Web Worker, painting, constrained joint drags, mirrored edits, pose overrides, rig extension, finger chains, linked tail and cape poses, prop picking and animation, undo/redo, local OBJ materials and images, and animated GLB download and reimport. They validate exported GLBs with the Khronos glTF Validator. You do **not** need a browser installed on the EC2 host.

## Using the studio

**Work lives in the current tab.** There are no accounts, cloud project storage, or background saves. Export before refreshing or switching characters. `Ctrl/Cmd + S` downloads the current character, its held prop and all nonempty clips as GLB. Reopen it with **Import**. History, editor settings, pinned landmarks and the mask of which vertices were hand-painted are session-only; the resulting joints and weights are exported.

### 1. Import and check a model

- Drag files into the studio or click **Import**. Select **one** main model and its dependencies in the **same** selection. Unpack ZIPs first. Sidecars are resolved locally by filename, not fetched from the URLs in the model. Avoid duplicate filenames in different folders.
- **GLB** is the preferred single-file input. For **glTF** include `.bin` buffers and images. Draco and Meshopt decoding are bundled. For **OBJ**, include the matching `.mtl` and referenced images; the mesh alone has no rig and may have a plain material. **FBX** import supports a subset of Three.js's FBX loader; include external images if not embedded.
- For an unrigged **Hunyuan3D** output, prefer a textured, upright humanoid GLB in a neutral A- or T-pose. Keep feet, arms and legs apart. This imports an existing model; it does not run Hunyuan or any AI service. A non-humanoid can be imported, but the humanoid template is not suitable for it.
- Review vertex, triangle, bone and clip counts. The topology check approximately welds coincident positions for analysis only; UV seams and mesh indices are not welded in your model. Open edges or islands are a prompt to inspect clothing, hair and disconnected pieces, not proof the model is unusable.
- For an unskinned input, choose **Y** or **Z** as the source up axis, adjust facing and optionally set height in meters. The working mesh is centered and grounded, Y up, +Z forward. A rigged input keeps its bind-space scale and orientation instead. **Replace character** clears the previous project and its undo history. To bring in *only* animation, use **Add motions** instead.

### 2. Fit and edit the skeleton

1. In **Rig**, use **Auto-rig** for an upright biped. It estimates an initial arm spread from the silhouette and places a **21-joint proportional template**. This is guided fitting, not automatic anatomical detection.
2. Adjust A/T pose, arm spread, shoulders, hips and stance. **Drag individual joints** to pin them in the view plane. Orbit or switch to a side view to correct depth. Pins ignore subsequent slider changes; use **Clear pins** to release them. Turn off **Mirror joint pins** for asymmetry.
3. **Generate rig** computes normalized weights in a Web Worker and adds nine starter motions. On an already rigged model this replaces the previous bones, weights and clips. You can undo it.
4. To keep an existing rig, **don't run Auto-rig again**. Select a joint and use **Extend bone** (`Shift+E`) to add a child along the current link. The new tip is selected, so you can repeat to build a chain. Or use **Hierarchy → Add bone** to choose a name, parent and optional length. Choose **None · Root** to make a separate root.
5. Drag a joint dot with **Select** (`Q`) to reposition it in the view plane, use **Move** (`W`) for individual axes, or type its transform. `Esc` cancels a drag. **Length** and its `−` / `+` buttons change the distance from the parent, even under a scaled parent. **Scale** changes the joint's local scale and affects its children, not the incoming link. Press `.` to zoom to the joint and `F` to frame the whole character.
6. **Mirror editing** reflects edits across X and extends both sides of a matched pair. Use `_L` and `_R` suffixes to pair custom joints. **Keep children fixed** leaves the children in world space while editing their parent. Parent choices exclude descendants to prevent cycles.
7. **Rig edits the rest skeleton**, not the visible mesh shape. Inverse binds are rebuilt so the mesh stays put. Adding a custom bone preserves the current clips and weights; **paint** the new bone's influence or recompute **Weights → Auto-weights** after placement. Deleting a bone reparents its children, merges/reassigns weights and removes its animation tracks. Check poses after hierarchy changes.

#### Add fingers to an existing hand

Select `Hand_L` or `Hand_R` in **Rig** and click **Fingers** in the inspector, or open **Hierarchy → Fingers** and choose the wrist. Pick one finger or all five, adjust **Hand size** and **Finger spread**, and choose whether to include the other hand. Each finger adds three editable joints (15 per full hand); recognized existing fingers are skipped. The camera zooms to the first new chain. You can undo the whole addition in one step.

**Bind finger weights** transfers nearby wrist influence to the new joints, leaving hand-painted rows and other bones' shares intact. This is an initial fit for open hands in A/T poses. It does not create fingers on the mesh. Check placement from several angles, correct the weights if needed, then try **Animate → Rotate** (`E`) on a knuckle. For a custom bind, disable the option, place the joints first and paint the fingers yourself.

#### Add a tail or cape

In **Rig → Hierarchy** choose **Tail** or **Cape**. Both append to the current skeleton, including after Auto-rig. Orbit to check the orange preview. Pick the parent (usually hips for a tail and chest for a cape), set length, tilt and offsets, then adjust the tail curve or cape width. Distances are percentages of character height. A tail has one chain; a cape has 2–7 strands. Each strand has 3–16 joints including the anchored base and tip.

Choose a **Skin** option before clicking **Add joints**:

- **Bones only** (default) leaves the mesh and weights untouched. Place the joints in Rig, then paint or calculate weights.
- **Bind nearby** is for an existing tail or cape. Prefer its own mesh in the **Mesh** list. Adjust **Bind radius** around the tail guide or the sheet between the cape strands. The tool blends into the old weights at the boundary and skips painted vertices. This is a proximity fit, not body-part detection: inspect the result in Weights, especially where the cloth touches the body.
- **Add fitted mesh** creates a new weighted tail or cape. Try it on Atlas to see the deformation without importing anything. Undo reverses the entire addition.

In **Animate** with **Lock bone lengths** on, select a new joint and drag the tip, or use **Bend** and **Sway** in the inspector. The base follows its parent without rotating the torso. Linked cape strands move together; rotating one joint turns that row. `K` keys the entire linked group. Moving or deleting a pose diamond acts on the group's other pose keys at that frame. Switch off **Link tail joints** or **Link cape strands** for individual joint edits. These are editable rotation keys, not cloth physics, wind or collision simulation.

### 3. Correct weights

Select a bone and enter **Weights**. Blue means no influence, red means full influence. Adjust brush radius and strength, then paint **Add**, **Subtract**, or **Smooth**. **Mirror brush** reflects the dab across X and uses the paired bone if present. Alt-click samples a vertex; type a percentage next to the vertex number to edit that bone's weight. A single-bone rig must stay at 100%.

Automatic binding uses distance falloff from bone segments, with up to four influences per vertex. It is not a heat-diffusion or collision solver. Check joints, accessories, fingers and surfaces close together. Central torso vertices that overlap shoulder weights are stabilized toward the nearest hips/spine/chest influence during import or rebind, reducing chest sinking when the shoulders and arms are posed. Hand-painted rows are left alone; if an existing painted torso still deforms, correct those vertices in Weights. The brush acts in a 3D radius, so a large dab can reach the other side of a thin surface. Each stroke is undoable. **Preserve painted vertices** keeps corrected rows during a rebind in this session.

### 4. Animate without stretching the rig

- Switch to **Animate** to preview Idle, Walk, Run, Jump, Crouch, Aim, Shoot, Reload and Death on Atlas or a generated rig. They are editable starting poses and motion curves, not motion capture or contact-corrected simulations. Use **Clips → Add motions** for the built-in set on another rig or select an animated GLB, glTF or FBX. The mapper uses normalized names, common humanoid aliases, rest orientations and scaled root/hip movement. Unmatched joints inherit their parent motion. Rename corresponding joints if needed; check feet, orientation and proportions.
- Select an existing clip or use **New clip** for a blank animation. Scrub to a frame and drag a joint **dot** with Select (`Q`), or use Move (`W`) for an axis. Orbit to change the drag plane. The inspector also accepts a **Target** in world coordinates. Release to key the edit, or press `Esc` during a drag to cancel.
- **Pose over motion** is on by default. For example, lower a hand in Idle and play: its arm rotations hold while the torso keeps breathing. A single manual key holds before and after its frame, even if it's not at frame zero. Two or more keys interpolate between your poses and hold outside that range. To start at rest, explicitly key that pose first. To loop seamlessly, match the end pose to the first.
- The stacked icon marks manual pose tracks. **Restore limb motion** / **Restore bone motion** brings back the original keys for that selection. Removing the last manual key on a track also restores its source. To edit an existing curve directly, turn **Pose over motion** off before editing it. The switch applies to the current clip and does not discard existing edits.
- **Lock bone lengths** is on by default. Drag a hand or foot to bend the two adjacent limb segments (inverse kinematics, or IK). The endpoint stops at its reach limit. A dashed line shows the gap to an unreachable target. The solver keys the chain together; one Undo reverses the whole drag, including its mirror. Feet and the prop hand keep their orientation during these moves. A free hand follows the forearm.
- Move the root to translate the whole character. Moving another joint, such as an elbow, turns its parent toward the target. Use **Rotate** (`E`) for direct control over the selected joint. These operations use the existing weights and do not edit the rest pose. **Rig** still allows rest-position and scale changes.
- The lock does not rewrite translation or scale already authored in a clip. Turn it off only for intentional free transforms, which can stretch the mesh. Use **Key rest pose** on a selected bone to restore its local rest transform at the playhead.
- When a prop is present, **Show prop in this animation** in the prop inspector lets you hide or restore it for the current clip without removing it from the project or losing access to its timeline row. The per-clip choice is retained in Rigflow GLB/glTF metadata.
- The channel diamond inserts/removes a key. Drag a diamond to retime it; moving onto another key on that track replaces it. With lengths locked, moving or deleting a manual hand/foot pose key also acts on its matching arm/leg pose keys at that frame. Turn off **Mirror editing** to work on just one side. Clip settings can rename, retime or delete a clip. The editor uses **24 fps**; the playback rate control changes preview speed, not export timing.

### 5. Select and animate a second model

Props start **free in the scene**. When importing one, **Start near** is only an initial placement aid: position or rotate the prop and pose the hand separately before connecting. Starting near never attaches it. When ready, select the prop and click **Connect**, tap its visible center dot or a point on its surface, then tap the target joint (or choose the bone by name). The picked point becomes the string-like mount pivot. Connecting preserves the current placement and the prop continues to have its own editable animation. **Disconnect** freezes it at its current position again; reconnect to another point or bone whenever needed. Press `Esc` to cancel an in-progress connection. The **Highlight** control (or `H`) adds a high-contrast prop-shaped silhouette without hiding the character.

1. Try **Animate → Aim → Add prop → Try demo camera** on Atlas. For your own object use **Add prop** or **Import → Held prop**, and select one GLB, glTF, FBX or OBJ with its dependencies. It starts free in front of the character. Optionally choose **Start near** to set its initial placement; it will still remain independent. The model is centered and sized relative to the character. Its parts and materials move as a single rigid object; its own skeleton and clips are ignored.
2. The prop starts selected with orange corners and a Move gizmo. Re-select it by clicking the model, its **name in the viewport**, **Held prop** in the inspector, or its timeline row. The name also reveals a hidden prop. Use the crosshair or `.` to focus and **Solo** to see the object without the character. Toggle its high-contrast silhouette with **Highlight** or `H`; the character remains visible. `F` exits Solo and frames the character. Select **Pose** or a joint to return to bone editing.
3. Use `W` **Move**, `E` **Rotate**, `R` **Scale** or the grip fields. You can also drag the selected model in the view plane with `Q` or `W`. `Esc` cancels a drag. This edits the **shared grip** used by clips that have no prop keys, independently of the bone length lock.
4. To animate just the object, choose a clip and press **Key prop** (`K`) at the starting frame. Scrub to another frame and move, rotate or resize it. Edits now **auto-key the prop in this clip only**. For example, key a camera at frame 0, then at frame 24 set its offset Y to `0.1` and play. One key holds; multiple keys interpolate. The diamond and `Delete` work on the prop row too. **Clear keys** returns this clip to the shared grip. **Key shared grip** sets just the current frame to that fit.
5. **Connect** is a deliberate two-step operation: choose a dot or surface point on the placed prop, then choose the target bone. That pivot follows the joint like a slim string, while preserving the current prop placement and its local animation. You can pick a different point or bone later. **Disconnect** freezes the current attachment frame into the scene, so the prop can move independently again. Removing or replacing the prop clears its keys, not the character's bone tracks. Undo restores the previous object and keys together.
6. **Key hold pose** poses both arms at the current frame. For **Aim**, **Shoot** and **Reload**, **Fit clip** can refit both hands throughout the current motion after resizing a prop or reopening an older clip. It asks before replacing arm rotations. Both actions are undoable and require recognizable left/right arm chains, e.g. `UpperArm_R → Forearm_R → Hand_R` and their `_L` partners. Only one hand actually parents the prop. Check the other palm, wrist angles and fingers, especially for unusual shapes; fine-tune with normal pose keys.

### Image texturing

In the Inspector, open **Image texturing**, upload a front image and optionally a back image, then choose the exact character or held-prop mesh. Auto-fit detects the subject bounds in each photo and maps those bounds to the model; it keeps the original photo unchanged. Drag the alignment box for manual correction. Adjust scale/offset and sharpening, and bake a 3072×2048 or 6144×4096 directional atlas. Side/top/bottom atlas tiles are raster-filled from the front/back views. You can download the PNG atlas or export the model as GLB/glTF with the texture embedded. A single photo cannot invent hidden-side detail; it fills those surfaces from the available views. Aligned orthographic T-pose photos fit best.

### 6. Export

- **Include held prop** is checked by default, independent of the viewport eye icon. The prop's transform channels target an ordinary node under its socket, attached to a bone or to the scene. Excluding the prop also omits its keys and any otherwise empty clips. Rigflow GLB/glTF files store optional markers to recover the separate grip, picked attachment pivot, authored key times and tail/cape groups. Other tools can strip these markers. FBX is not an editable grip or group interchange format.
- **Export** a binary **GLB**, embedded JSON **glTF**, or experimental **FBX**. Choose all clips, the current clip, or the rest pose. Empty tracks are skipped. The download is built from a separate bind-pose scene, excluding grid, lights, gizmos, weight colors and UI. Sparse keys may gain endpoint samples to preserve clip duration.
- Pose edits play as ordinary animation channels in other viewers. GLB/glTF also store optional Rigflow animation metadata so you can recover the original motion and continue editing sparse poses after reimport. FBX and tools that strip metadata keep only the resulting curves.
- **Keep GLB as the master copy.** FBX uses a browser exporter with a Blender preset, not Blender running on the server. Axis conventions, physical scale, animation names, vertex splitting and texture fidelity can vary. Check playback in the destination engine. If FBX is required for production, an alternative is to import the GLB into desktop Blender, check the actions and bind pose, and export FBX for that specific engine.

### Controls

| Input | Action |
| --- | --- |
| Drag empty space / right-drag / wheel | Orbit / pan / zoom |
| Axis widget or camera menu / `F` | Snap view / frame character |
| `1`, `2`, `3` | Rig, Weights, Animate |
| `Q`, `W`, `E`, `R` | Select, move, rotate, scale (props, Rig, or unlocked bone edits) |
| `Shift+E`, `.` | Extend the selected bone (Rig), focus the selected joint or prop |
| `G`, `B`, `/` | Grid, skeleton, search visible hierarchy |
| `Space`, `←`, `→` | Play/pause, previous/next frame |
| `K`, `Delete` | Insert key, remove current key for the selected bone, linked chain or prop in Animate; Delete in Rig asks to delete the bone |
| `Shift` + paint / `Alt` + click | Subtract / sample a vertex |
| `Ctrl/Cmd + Z`, `Ctrl/Cmd + Shift + Z` | Undo / redo |
| `Ctrl/Cmd + S`, `?` | Download GLB / shortcuts |

### Scope and limits

- One working character and one rigid prop, each possibly with multiple meshes. The starter template has 21 joints and no face controls. Finger, tail and cape chains are optional. Hold poses can gently curl recognizable finger chains. IK authors regular rotation keys; it is not a persistent constraint, joint-limit simulation, collision solver or automatic floor-contact system. Unusual rigs, nonuniform inherited scales and imperfect skin weights can still cause distortion. There is no server renderer or Blender backend.
- Guardrails per import: 100 MiB total, 500,000 vertex entries, one million triangles, 512 joints and a 350,000 joint-sample processing budget. Sparse frame-aligned linear curves keep their key times; other supported bone curves are sampled. Very large textures, compressed input and dense clips can still exceed client memory. Use trusted files; simplify geometry or reduce texture size if necessary.
- Only the first four skin influences are imported and normalized. The editor stores joint translation, quaternion rotation and scale. Arbitrary scene nodes, authored controls/constraints, morph animation, advanced shaders, texture extensions and untagged object-only animation are not guaranteed to round-trip. Bake complex rigs down to deform bones and use standard PBR materials with PNG/JPEG images. Keep the original source files.
- The undo stack keeps up to 35 edits with a separate budget for skin snapshots and prop geometry; large edits can shorten it. Mirroring is geometric, not topology pairing. Use a centered, symmetric bind pose for best results.

## Deploy to Ubuntu on EC2 (4 GB RAM, 20 GB disk)

### Architecture

```text
Developer computer: npm ci → tests → npm run build → dist/ → archive + checksum
                                                               │ SCP / SSH
Ubuntu EC2: Nginx serves HTML, JS, CSS, fonts, worker and decoders over HTTPS
                                                               │
Visitor browser: local model files → WebGL 2 + Web Worker → local download
```

Build **off the instance**. This keeps Node, `node_modules`, the build, browser tests, user meshes and texture processing off your 4 GB / 20 GB machine. The static build is about 3 MiB in this version; check `du -sh dist` after each build. Nginx needs no GPU, Python, Node service, database, model weights or swap for this architecture. Browser memory and graphics support on the **visitor's device** matter most for editing. The hosting steps work for either x86-64 or ARM Ubuntu because only static data is transferred.

The commands below assume a standard Ubuntu 22.04/24.04 LTS AMI, the `ubuntu` SSH user with `sudo`, a Bash workstation with OpenSSH, `tar` and `sha256sum`, and a site at the domain root. Replace **all** sample addresses, key paths, and domain names. If the host already serves sites, check for naming/port conflicts and keep their configurations intact.

### 1. Prepare networking and SSH

1. For direct public access, the instance needs a public IP, a route to an Internet Gateway, and an EC2 security group. Use a stable address for DNS (for example, an Elastic IP; check AWS pricing). Point an `A` record such as `rig.example.com` at the public IPv4 address. Only publish an `AAAA` record if IPv6 is configured end to end.
2. Allow inbound TCP **22** from your administrator IP only (for example `your.ip.address/32`). Allow **80** and **443** from your intended visitors. For a public website use `0.0.0.0/0` on those two web ports and `::/0` only if using IPv6. Leave Vite ports **5173/4173** closed. Permit outbound DNS and package/certificate access. For a private site restrict the network or add authentication; Rigflow does not provide a login.
3. On the **workstation**, set the following in your shell. Use the same shell for the release step. Verify the server's SSH fingerprint on first connection. Never copy your private key into the project or onto the server.

```bash
KEY="$HOME/.ssh/your-ec2-key.pem"
HOST="203.0.113.10"                    # replace with the EC2 address or SSH DNS name
TARGET="ubuntu@$HOST"
chmod 400 "$KEY"
ssh -i "$KEY" "$TARGET"
```

### 2. Install Nginx once (on the EC2 host)

```bash
cat /etc/os-release
free -h
df -h /
sudo ss -ltnp                       # check whether another service owns 80/443
sudo apt-get update
sudo apt-get install -y nginx ca-certificates
sudo systemctl enable --now nginx
sudo install -d -m 0755 /var/www/rigflow/{releases,assets}
sudo ufw status
```

If UFW is **already active**, ensure it allows your SSH source before making any firewall changes. For a public site run `sudo ufw allow 'Nginx Full'` (or add equivalent scoped 80/443 rules for a private site). Do not enable a firewall blindly over SSH. Keep the EC2 security group restrictive as well. Exit back to your workstation with `exit`.

### 3. Build, verify and publish a release (from your workstation)

Run this inside the checked-out repository. Review `git status` first: the release label uses your current commit, but npm builds the files actually on disk. Use a clean checkout for reproducible releases. Run the browser suite above before publishing if possible.

```bash
node --version
npm --version
git status --short
npm ci && npm test && npm run build
du -sh dist
ls -la dist
```

**Stop if any build or test failed.** Then run this block. It sends only `dist/` and a checksum. The SSH command verifies the archive, extracts as the unprivileged login user, installs root-owned static files, and atomically replaces a symlink. It assumes Ubuntu's normal passwordless `sudo` for the SSH user.

```bash
(
  set -euo pipefail
  : "${KEY:?Set KEY first}" "${TARGET:?Set TARGET first}"
  test -s dist/index.html && test -d dist/assets
  RELEASE="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
  ARCHIVE="rigflow-$RELEASE.tar.gz"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  tar -czf "$TMP/$ARCHIVE" -C dist .
  (cd "$TMP" && sha256sum "$ARCHIVE" > "$ARCHIVE.sha256")
  scp -i "$KEY" "$TMP/$ARCHIVE" "$TMP/$ARCHIVE.sha256" "$TARGET:./"
  ssh -i "$KEY" "$TARGET" bash -s -- "$RELEASE" <<'REMOTE'
set -euo pipefail
cd "$HOME"
release="$1"
base=/var/www/rigflow
dest="$base/releases/$release"
archive="rigflow-$release.tar.gz"
sha256sum -c "$archive.sha256"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
tar -xzf "$archive" -C "$stage"
test -s "$stage/index.html"
test -d "$stage/assets"
sudo mkdir -m 0755 "$dest"            # fails rather than rewriting an old release
sudo cp -R "$stage/." "$dest/"
sudo chown -R root:root "$dest"
sudo chmod -R u=rwX,go=rX "$dest"
# Keep old hashed chunks available for already-open tabs and lazy imports.
sudo cp -a "$dest/assets/." "$base/assets/"
sudo ln -s "$dest" "$base/next-$release"
sudo mv -Tf "$base/next-$release" "$base/current"
readlink -f "$base/current"
rm -- "$archive" "$archive.sha256"
REMOTE
)
```

There is no need to transfer `.git`, source files, credentials, models or `node_modules`. The release directory contains the complete static build. `/var/www/rigflow/current` selects the active release. `/var/www/rigflow/assets/` is a shared pool of fingerprinted files for current and older tabs.

### 4. Configure the site (on the EC2 host)

SSH back in with `ssh -i "$KEY" "$TARGET"`. Change `rig.example.com` and `203.0.113.10` below to your DNS name and public IP **before** enabling this config. For an initial IP-only HTTP test, use the real IP as the `server_name` and add a domain later. Only include the IPv6 listen directive if supported on the instance.

```bash
sudo tee /etc/nginx/sites-available/rigflow >/dev/null <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    server_name rig.example.com 203.0.113.10;
    root /var/www/rigflow/current;
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/javascript application/json application/wasm image/svg+xml;

    # Hashed JS, CSS, fonts, workers and decoder resources.
    location ^~ /assets/ {
        root /var/www/rigflow;
        try_files $uri =404;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header X-Content-Type-Options nosniff always;
    }

    # Refresh the entry point on each visit. Never return HTML for missing JS.
    location / {
        try_files $uri $uri/ =404;
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }
}
NGINX
sudo ln -s /etc/nginx/sites-available/rigflow /etc/nginx/sites-enabled/rigflow
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl is-active nginx
curl -fsSI -H 'Host: rig.example.com' http://127.0.0.1/
```

Create the `sites-enabled` symlink only once. On an existing install, back up that site's configuration first, especially if Certbot has already edited it. Leave the default Ubuntu `include /etc/nginx/mime.types;` in the `http` block of `/etc/nginx/nginx.conf`. Web Workers must be served as JavaScript, not HTML or `application/octet-stream`. Check `grep wasm /etc/nginx/mime.types`; if missing, add `application/wasm wasm;` **inside** its `types { ... }` block, then test and reload Nginx. No upload size setting or reverse proxy is needed.

### 5. Enable HTTPS and verify

After DNS points at your instance and the domain is publicly reachable on port 80, use Certbot with Nginx. Use your real domain; the example below is not an IP-only certificate setup.

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d rig.example.com --redirect
sudo nginx -t
sudo certbot renew --dry-run
systemctl list-timers --all | grep certbot
```

For a non-public site use your organization's certificate method or DNS validation instead. From outside EC2, check the actual website:

```bash
SITE=https://rig.example.com
curl -fsSI "$SITE/"
curl -fsS "$SITE/" | grep 'Rigflow'
curl -sSI "$SITE/assets/not-a-real-file.js"   # expect 404, not index.html
```

- Open the HTTPS URL. Atlas should appear, not the default Nginx page. Confirm `index.html` is revalidated and the hashed files under `/assets/` load with the correct MIME types.
- Play a clip, import a small mesh, generate a rig, paint a weight, and export and reopen a GLB. In browser developer tools verify the worker runs, the model does not POST to EC2, and there are no missing chunks. Loading a file format for the first time may fetch a local JS decoder or exporter from the site.
- If the wrong site appears, check DNS, `server_name`, security group, UFW and `sudo nginx -T`. For 403s check `namei -l /var/www/rigflow/current/index.html` and directory traversal permissions. For a blank editor check the browser console, WebGL 2 availability, and missing or mis-served JS. Don't open `dist/index.html` via `file://`.

### 6. Update, roll back and maintain the 20 GB disk

- To update, check out the intended revision **locally**, rerun tests and repeat step 3 with a new timestamp. No Nginx restart or Certbot reconfiguration is needed for new static content. Refresh the browser to load the new release.
- To roll back, SSH in, list releases and substitute a known-good directory name below. Check that the release and its shared assets still exist. This switches only the website, not any user's local files.

```bash
base=/var/www/rigflow
ls -1 "$base/releases"
readlink -f "$base/current"
previous='REPLACE_WITH_A_RELEASE_DIRECTORY_NAME'
old="$base/releases/$previous"
test -s "$old/index.html" && test -d "$old/assets" && \
  sudo cp -a "$old/assets/." "$base/assets/" && \
  sudo ln -s "$old" "$base/rollback-$$" && \
  sudo mv -Tf "$base/rollback-$$" "$base/current"
readlink -f "$base/current"
```

- Keep at least the active and previous good releases. Monitor `df -h /`, `free -h`, `sudo du -sh /var/www/rigflow/* /var/log/nginx`, `sudo journalctl --disk-usage`, and `sudo tail -n 50 /var/log/nginx/error.log`. Keep Nginx log rotation and Ubuntu security updates enabled. Prune only reviewed, inactive release directories. Do not delete shared assets referenced by retained releases or likely to be needed by open tabs. Avoid storing large source models or browser binaries on this host.

## Project layout

- `src/studio/` — project and joint math, original Atlas and camera geometry, IK, prop transforms, finger/tail/cape rigs, pose curves, retargeting, file conversion, skinning and topology Worker.
- `src/view/` — Three.js renderer, camera, transform gizmos, overlay picking and brush.
- `src/ui/`, `src/useStudio.ts` — workbench components, commands, history, file jobs and playback.
- `tests/` — unit and Playwright tests. Fixtures are built in memory, not downloaded.
- `dist/` — generated, untracked deployment files, including `third-party-notices.txt` for bundled dependencies. Use only models and motions that you have the rights to use.
