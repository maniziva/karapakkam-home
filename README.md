# HomeMate

HomeMate is a responsive household management app for one shared 2 BHK rental home. It starts with seven local profiles: two admins and five members.

## Requirements

- **Platforms:** Responsive desktop web and mobile web.
- **Household:** One home with seven initial members, two admins, and five members.
- **Roles:** Admins can add, rename, update, and remove members. Removing a member makes them inactive so historical expense and repayment records remain available. A household must retain at least one active admin.
- **Permissions:** Admins manage members and cleaning tasks, and can record rent, electricity (EB), and internet expenses. Members can record other household expenses. Each expense can be split equally among selected active members; all active members are selected by default.
- **Login:** Members choose their name as a username. Admin profiles also require a shared 4-digit PIN, set on first admin use in each browser. The PIN verifier is stored locally; roles remain local profile settings.
- **Repayments:** Manually record member-to-member cash or UPI repayments. Balances reflect recorded expenses and repayments.
- **History and reports:** Browse expense history by month; see monthly totals, each expense's participants, average participant share, category totals, and member balances.
- **Cleaning:** Assign dated cleaning tasks to household members, mark tasks complete, remove tasks, and optionally repeat a task weekly. Completing a recurring task queues its next weekly occurrence.
- **WhatsApp:** Prepare and open a WhatsApp share message for a cleaning reminder. Sending is completed by the user in WhatsApp.

## Run

Open `index.html` in a modern browser. No build step, package installation, or backend setup is needed.

## Design and implementation

The username selector lists active local profiles. Admins see member-management controls and the restricted cleaning and utility expense actions; members can record other household expenses. The interface uses a left navigation rail on desktop and a slide-in navigation menu on mobile. The overview summarizes monthly spend, the signed-in profile's balance, member count, upcoming cleaning, recent activity, and the household roster.

Household data is saved in this browser's local storage. It is not shared between devices or browsers, and clearing browser data can erase it. The Admin PIN is only a casual lock, not secure authentication: someone with access to browser developer tools can bypass it. Anyone can still choose a member profile. Do not use this version for sensitive data or expose it publicly. To reset a forgotten PIN without deleting household data, remove the `homemate-admin-pin-v1` local-storage entry in this browser; the next admin login will set a new one.

The Supabase files from the earlier setup are retained but are not used by this local-only version. Existing data in your Supabase project is not changed or imported. The WhatsApp button prepares a reminder for the user to send.
