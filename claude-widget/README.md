# iPhone widget (Claude app)

Source of the "Container Tracker" Home and Lock Screen widget, which runs in the
Claude app on iPhone (iOS 26.4+). It reads the app's read-only proxy
(`https://container-tracking-seven.vercel.app/api/tracktainer?action=list`)
about every hour, so the Tracktainer key never leaves the server.

- Small/medium: next container to arrive (days to ETA, delay, number), a
  port-to-port voyage line, and a button to step through shipments.
- Large/extra large: the same plus a list of all shipments; rows open
  `/#/track/<id>` in the web app.

The live widget is the Claude artifact "Container Tracker"; this folder is a copy
for reference. If Vercel Deployment Protection is turned on, the widget can't load data.
