# HomeMate

HomeMate is a responsive household management app for Chennai Home, one shared 2 BHK rental home. It integrates with Supabase tables for the shared seven-person household.

## Requirements

- **Platforms:** Responsive desktop web and mobile web.
- **Household:** One home with seven initial members, two admins, and five members.
- **Roles:** Admins can add, rename, update, and remove members. Removing a member makes them inactive so historical expense and repayment records remain available. A household must retain at least one active admin.
- **Permissions:** Admins manage members and cleaning tasks, and can record rent, electricity (EB), and internet expenses. Members can record other household expenses. Each expense can be split equally among selected active members; all active members are selected by default.
- **Login:** Household users sign in with their Supabase email and password.
- **Repayments:** Manually record member-to-member cash or UPI repayments. Balances reflect recorded expenses and repayments, and the dashboard suggests whom a member should pay or who owes them.
- **History and reports:** Browse expense history by month; see monthly totals, each expense's participants, average participant share, category totals, and member balances.
- **Cleaning:** Assign dated cleaning tasks to household members, edit or remove tasks, mark tasks complete, and optionally repeat a task weekly. Completing a recurring task queues its next weekly occurrence.
- **WhatsApp:** Prepare and open a WhatsApp share message for a cleaning reminder. Sending is completed by the user in WhatsApp.

## Run

Serve the app locally on port 3000:

```bash
python3 -m http.server 3000
```

Then open `http://localhost:3000/index.html`. This address also matches the default Supabase password-recovery redirect.

## Deploy to GitHub Pages

The `main` branch deploys automatically to GitHub Pages. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**. The first deployment will run after the workflow is pushed; subsequent pushes to `main` publish updates.

For the HomeMate site in this repository, the URL is `https://maniziva.github.io/karapakkam-home/`. In the Supabase dashboard, open **Authentication → URL Configuration** (or go to [the project's URL Configuration](https://supabase.com/dashboard/project/bepbyrxhslblgjphhink/auth/url-configuration)). Set **Site URL** to `https://maniziva.github.io/karapakkam-home/`, then add these entries to **Redirect URLs**:

- `https://maniziva.github.io/karapakkam-home/`
- `https://maniziva.github.io/karapakkam-home/index.html`
- `http://localhost:3000/`
- `http://localhost:3000/index.html`

The app's password-recovery flow redirects back to the page where the request was made, so each deployed or local page URL must be allowed by Supabase.

## Design and implementation

The username selector lists active local profiles. Admins see member-management controls and the restricted cleaning and utility expense actions; members can record other household expenses. The interface uses a left navigation rail on desktop and a slide-in navigation menu on mobile. The overview summarizes monthly spend, the signed-in profile's balance, member count, upcoming cleaning, recent activity, and the household roster.

Household data is loaded from and saved to the Supabase project configured in `supabase-config.js`. Access is controlled by Supabase Auth and row-level security. On a device with an existing Supabase session, users can set a six-digit quick-unlock PIN; the app stores only a salted hash in that browser, not a PIN column in the database. The PIN is a convenience lock, not a replacement for Supabase Auth. Signed-in users can change their password from the sidebar without requesting a recovery email; Supabase manages passwords securely and the app never stores them as readable text. Browser storage is not the source of household records. The WhatsApp button prepares a reminder for the user to send.
