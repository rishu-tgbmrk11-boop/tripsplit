# 2-minute demo script

Shows a multi-stop trip, a late joiner, expenses and the final settlement, using the live site on a phone-sized window.

**Before recording:** open https://tripsplit-gilt.vercel.app in a phone-sized window (or a phone). Close other tabs. Speak over each step; the times are a guide.

---

### 0:00 to 0:15 · The problem and the demo
- **Say:** "Group trips have several stops, friends who join late, and one person who ends up doing the maths. TripSplit plans the route together and settles costs fairly."
- **Do:** tap **Open the Rajasthan demo trip**. It opens on the Route tab, acting as Aman, the admin.

### 0:15 to 0:40 · Multi-stop route and travel modes
- **Do:** scroll the route: Delhi → Jaipur (train) → Ajmer (cab) → Pushkar (cab) → Udaipur (bus). Point at the map (road journeys follow the real road) and the "km by road" and time under each journey.
- **Say:** "Every journey between two stops has its own mode. Ajmer was added on Day 3 between Jaipur and Pushkar, and both new journeys kept the cab."
- **Do:** tap the mode chip between Pushkar and Udaipur, pick **Train**, show it saved for that journey only.
- **Optional (5 s):** tap **Places & local food** on Jaipur to show the AI guide.

### 0:40 to 1:05 · The late joiner
- **Do:** open the **People** tab. "Neha joined on Day 4 at 10:30 through the invite link; the app recorded the time."
- **Do:** go to **Expenses**. Point at "Neha not charged (joined later)" on the Day 2 dinner, and the scooter rental split 4 ways.
- **Do:** tap **+ Expense**, type 1800, "Amber Fort tickets", set the date to Day 2. Show the **Who pays what** preview: Aman, Riya, Karan ₹600 each, "Neha isn't charged: hadn't joined yet", and the admin-only **Include** button. Close without saving (or save it).
- **Optional (15 s), if you have a bill photo on the phone:** tap **Scan a bill** instead of typing; title, total, date and stop fill in, and the bill's items are listed under **By item**. Untick Riya on the drinks: "the GST is shared in proportion to what each person had."
- **Optional (10 s):** tap **Say it** and say "Riya paid 900 for lassi and kachori split with Karan". The form fills itself; you check it and tap Add.
- **Optional (10 s):** in a new expense, switch the currency from ₹ to **$ USD**, type 45: today's rate fills in and it shows "= ₹4,172.85" (or whatever today's rate gives). Everyone splits the rupee amount.

### 1:05 to 1:20 · Two phones, same trip
- **Do:** tap the person switcher at the top right, switch to **Neha**.
- **Say:** "This is Neha's phone. Her balance is only her share of the scooters, ₹300. Tap her name and **Why this balance?** lists exactly which expenses she was and wasn't charged for."
- **Optional (10 s), with a second phone or window:** open the same trip as another person and add an expense on one; it appears on the other within half a second with a toast.

### 1:20 to 1:50 · Close the trip and settle
- **Do:** switch back to **Aman**, open **Balances**, scroll down and tap **Close trip**.
- **Do:** show the analysis: total ₹12,600, paid vs consumed chart, category donut, day-by-day bars.
- **Do:** scroll up to **Settle up**: "Three payments, Karan, Riya and Neha each pay Aman, instead of seven if everyone paid back each payer. This is the fewest possible."
- **Do:** tap **Received?** on Neha → you to show Aman's UPI QR and the WhatsApp reminder, then **Received by UPI**. Her balance goes to zero.
- **Say:** "Only Neha or Aman can mark this payment; nobody else in the group can, not even the admin."

### 1:50 to 2:00 · Wrap up
- **Do (5 s):** tap **Share the trip recap** under the analysis: a story-sized card with the route, the total and who spent what, ready for WhatsApp. (Or **Download as a spreadsheet (CSV)**.)
- **Say:** "Money is integer paise in deterministic code, every Section 5 edge case is tested against the live site by a script that drives four phones at once, edits from two phones never overwrite each other, and you can install it and use it with no network. Code and README are on GitHub."

---

**If something goes wrong on camera:** reload the page (the trip is saved on the server), or open a fresh demo from the home page.
