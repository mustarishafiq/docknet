# DockNet

[Bahasa Melayu](README.ms.md)

Reads the weight from a weighbridge indicator, waits until it is stable, then saves the weigh in and weigh out.

![Demo: a lorry is weighed in with its load, then out empty, and the ticket shows the net weight](docs/images/demo.gif)

- The screen turns green only when the weight is stable and ready to save
- Lorries, tankers and trailers, with the weight of each container and the goods inside
- Deductions for moisture, dirt or packaging, by percentage or kg, shown on the slip
- One weighing for regular lorries, using the empty weight already recorded
- A yard list of containers and chassis that were left behind, to be picked up by any lorry
- Weekly driver weights, taken off the lorry weight
- A queue with booked time slots, and an outdoor screen that tells drivers when to come in
- Orders (PO/DO) with the balance left, and a warning when a lorry is over its load limit
- Cameras that keep a picture of every weighing and fill in the plate
- Traffic lights and a barrier, through a network relay
- Prices, invoices and supplier statements, as PDF, by email or WhatsApp
- Customer statements that show how long each amount has been owed
- Export of invoices to SQL Account, AutoCount, Xero and QuickBooks
- A private page for each customer with its own loads, orders, invoices and statement
- A touch screen where drivers weigh themselves
- Slips, invoices and statements sent by themselves on WhatsApp, from your own business number
- Part payments with a method and a numbered receipt, and the balance on each invoice
- E-invoices sent straight to LHDN MyInvois: sales, credit, debit and refund notes, self-billed purchases and one combined invoice a month, with the QR code on the PDF
- Several weighbridges and branches in one system, and a head office page for sites that are far apart
- An [API and webhook](docs/API.md) for other systems, and an encrypted backup of records and pictures outside the PC
- A list of lorries with their usual empty weight, and a warning when one is far off
- Reminders before road tax, PUSPAKOM, driving licences and calibration certificates expire
- Company and product lists that find spelling duplicates and merge them
- Ticket corrections that never touch the weights, and a record of who did what
- Reports by product, company, lorry, driver, day, month or hour, as PDF or Excel
- Five user roles: admin, supervisor, operator, accounts and viewer
- English and Malay, on screen and on every document
- Works without internet, on the PC next to the weighbridge

| Containers | Yard |
|---|---|
| ![Weighing a container lorry, with the net weight of the goods](docs/images/trailer.webp) | ![Containers and a chassis in the yard, each with its weight](docs/images/yard.webp) |
| **Queue** | **Orders** |
| ![Lorries waiting in line and the time slots for today](docs/images/queue.webp) | ![Orders with how much was delivered and the balance](docs/images/orders.webp) |
| **Invoices** | **Outdoor screen** |
| ![An invoice made from the weighing tickets](docs/images/invoices.webp) | ![Screen for drivers with the plate, weight and next lorries](docs/images/display.webp) |
| **Customer statement** | **Reports** |
| ![A customer's balance, how long it has been due, and each invoice and payment](docs/images/statement.webp) | ![Loads and tonnes for each product](docs/images/reports.webp) |
| **Driver kiosk** | **Customer portal** |
| ![A driver weighs in by touch screen](docs/images/kiosk.webp) | ![A customer sees its own loads and what it owes](docs/images/portal.webp) |
| **Drivers** | **Overview** |
| ![Drivers with their latest weight and who is due](docs/images/drivers.webp) | ![Tonnes received and dispatched each day](docs/images/summary.webp) |
| **Sites** | **MyInvois** |
| ![Head office page with the live weight and tonnes of every site](docs/images/sites.webp) | ![A sales invoice accepted by LHDN](docs/images/myinvois.webp) |
| **Credit, debit or refund** | **Combined invoice for the month** |
| ![A credit note for one load of an invoice](docs/images/credit.webp) | ![Sales of the month that go to LHDN as one e-invoice](docs/images/combined.webp) |
| **Weigh once** | **Deduction** |
| ![A regular lorry finished in one weighing with its recorded empty weight](docs/images/once.webp) | ![A ticket with weight taken off for moisture and packaging](docs/images/deduction.webp) |
| **Part payments** | **Expiry dates** |
| ![An invoice with two payments and the balance](docs/images/payments.webp) | ![Road tax, inspection, licence and calibration dates that are due](docs/images/expiry.webp) |
| **Lists** | **Activity** |
| ![Lorries with their usual empty weight, one of them unusual](docs/images/lists.webp) | ![Who weighed and corrected each ticket](docs/images/activity.webp) |

<details>
<summary>On a phone</summary>

| Demo | Weigh | Yard | Malay |
|---|---|---|---|
| ![Demo on a phone](docs/images/demo-phone.gif) | ![Weighing on a phone](docs/images/weigh-phone.webp) | ![Yard on a phone](docs/images/yard-phone.webp) | ![Weighing page in Malay](docs/images/malay-phone.webp) |

</details>

The names and figures in these pictures are sample data.

## Start

1. Install Node.js 22.13 or newer on the PC connected to the indicator.
2. Windows: double-click `start.bat`. Other systems: `npm install`, then `npm start`.
3. Open http://localhost:8080 and create the admin account.

The system starts with a simulator. To use it from other PCs or phones on the same network, set `HOST=0.0.0.0` before starting. Traffic is not encrypted (HTTP), so use it on an internal network only.

### Upgrade

1. Close the old system and keep a copy of its `data` folder.
2. Extract the new version into a new folder, then copy the old `data` folder into it.
3. Open `start.bat` in the new folder. The database is updated automatically. The first install in a new folder needs internet.

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Server address |
| `PORT` | `8080` | Web port |
| `DATA_DIR` | `./data` | Database and backup location |

## Language and system name

- English is the default. Switch to **Melayu** on the login page, in the side menu, or under **More** on a phone. The choice is saved in that browser only.
- Slips and CSV files follow the selected language.
- Change the system name and the company name in **Settings > General**. Slips use the company name.
- Translations are in `public/lang.js`.

## Connect the real indicator

1. Plug in the serial/USB cable and set the indicator output to *continuous*. Close any other program that uses the same COM port.
2. Open **Settings > Weighbridges**, choose **Real indicator** and the port, then press **Detect settings automatically**.
3. Compare the detected weight with the indicator display, then press **Yes, use these settings**.

If nothing is found, open **Manual serial settings** and enter the values from the indicator manual. **Raw data** shows what is being received.

Before real use, compare the system with the indicator display at several weights, including empty and fully loaded.

## Lorries, trailers, containers and tankers

- **Lorry and tanker:** two weighings, in and out. The goods weight is the difference.
- **Trailer:** weigh each time the load changes, and select what is on the lorry at that moment. The prime mover, chassis and each container are separate units. A container or chassis left behind appears in **Yard** and any lorry can pick it up, including the same one.
- Goods weight = loaded weight - empty weight of the same unit. The prime mover is weighed on every visit, so differences between lorries don't affect the result.
- If a chassis and container are left and picked up together, the goods weight can still be worked out even if they were never weighed separately.
- To get the weight of each of two containers, drop off or pick up one at a time and weigh after each. If there are not enough weighings, the system says what is still unknown and does not guess.

## Drivers

- Register drivers and weigh them every week on the **Drivers** page. A driver last weighed seven days ago is marked **Due**. Operators can record weights. Renaming or deactivating a driver needs a role that can edit lists.
- Select the driver at each weighing. Their weight is deducted from the lorry weight. Tick **Driver got out for this weighing** if no driver is on board.
- A ticket keeps the driver's weight at that time. Weekly updates don't change old tickets or lorries still on site.
- The same driver in and out doesn't change the goods weight. If the driver changes or gets out, the difference is accounted for.
- If one driver's weight is missing, no driver weight is deducted, and the system warns when that affects the result.

## Lists

- **Lorries**, **companies** and **products** fill themselves as lorries are weighed. After an upgrade they start with everything in the old tickets.
- The usual empty weight is the middle value of the last five visits, once there are two. An admin can register a fixed one instead. For a trailer it is the prime mover alone.
- If the empty weight is more than 300 kg off, the system asks before saving. Change the limit in **Settings > General**.
- Names follow the spelling in the list, so capital letters and extra spaces no longer create a second company. A name that looks like an existing one is pointed out while typing.
- **Possible duplicates** shows names that look the same. Merging changes every old ticket and report to one name and can't be undone.
- Operators can view the lists. Admins, supervisors and accounts can change them.

## Several weighbridges

- Add one in **Settings > Weighbridges**, each with its own indicator, cameras, lights and ticket prefix. The indicators must be connected to the PC that runs DockNet.
- A lorry can weigh in on one and out on another.
- Give each a **Branch** if they are at different places. The queue is separate for each branch, and records and summaries can be filtered.

## Head office and sites far apart

Each site runs its own DockNet, so weighing continues when the internet is down. The sites send their records to one head office, which shows them all on the **Sites** page: live weights, tickets, yard, invoices and totals.

1. At the head office, open **Settings > Head office**, choose **Head office** and save. On the **Sites** page press **Add site** and copy the key.
2. At the site, open **Settings > Head office**, choose **Site**, then enter the head office address and the key.
3. Old records are sent first. After that, changes arrive within seconds. After an outage the site catches up by itself.

- The site connects to the head office, so only the head office needs an address the sites can reach. Over the internet, use a VPN (such as Tailscale) or put DockNet behind an HTTPS reverse proxy. Do not open its plain HTTP port to the internet.
- The head office can send its companies, products and prices to every site.
- Records from a site are read-only at the head office. Correct them at the site.
- Camera pictures stay at the site.

## Deductions, weighing once and expiry dates

- **Deduction:** enter a percentage, kg or both when weighing out. Give a product its usual deduction in **Lists > Products** and it is filled in by itself. For a container, set it in **Yard**. The slip shows the weight before and after. Once a ticket is completed, only an admin or supervisor can change it, with a reason.
- **Weigh once:** when a regular lorry comes in loaded, switch on **Weigh once only** to use its recorded empty weight. It then does not need to come back empty. The slip shows that the empty weight was recorded earlier, and when. Set how many days a recorded weight can be used in **Settings > General**. 0 turns this off.
- **Expiry dates:** enter them on each lorry, driver and weighbridge. **Lists > Expiry dates** shows what is due, the operator sees a reminder when the lorry is weighed, and the daily report lists them.

## Queue and orders

- **Queue:** book a lorry into a time slot, or press **Lorry arrived** to give it a number. **Call** shows the number on the outdoor screen. Weighing in takes the lorry out of the queue.
- **Orders:** choose the order when weighing in. The page shows what was delivered and what is left. Enter the weight on the DO to see the difference.
- **Load limits:** set one for each vehicle type in **Settings > General**, or for a single lorry in **Lists**. The limit is for the lorry and load together. You can require an admin or supervisor to release an overloaded lorry.
- Each module can be turned off in **Settings > General**.

## Cameras, lights and barrier

- **Camera:** enter its snapshot (JPEG) address in **Settings > Weighbridges**. Pictures are saved in `data/photos` at every weighing.
- **Plate reading** needs one of these: a camera that reads plates by itself and sends them to DockNet, or a plate reader service such as Plate Recognizer. With a service, the pictures are sent to it. The operator can always correct the plate.
- **Lights and barrier:** one command on each line for a network relay, `http://...` or `modbus://address/unit/coil/on` (`on`, `off` or `pulse`).
- **DockNet only sends the open command. The barrier must have its own safety sensor (loop or photocell) and controller so it never closes on a lorry or a person.**
- **Outdoor screen:** open its link on a TV or tablet. It shows the weight, what the driver should do and who is next.

## Driver kiosk

1. Open **Settings > Weighbridges**, choose **Driver screens**, then under **Driver kiosk** choose where the driver stands: in the lorry, or outside.
2. Open the kiosk link on a touch screen beside the weighbridge.

- The driver types the plate, chooses delivery or collection, the company and the product, then presses **Weigh in now**. On the way out only the plate is needed.
- The weight comes from the indicator, as it does for an operator. The driver can't enter one.
- Trailers, overloaded lorries and anything that needs a decision are sent to the operator, and nothing is recorded.
- Anyone with the link can use the kiosk. Press **Make a new link** if it gets out.

## Prices, invoices and sending

- Set a price per tonne for each product, for one company, or on the order. **Invoices > To invoice** gathers the tickets that are not on an invoice yet.
- An issued invoice keeps its prices and tax. If something is wrong, void it, or press **Adjust** to issue a credit, debit or refund note. A ticket on an invoice can't be voided until that invoice is voided.
- **Payments:** press **Record payment** on an invoice for the full amount or part of it. Each one gets its own receipt to send. A payment entered by mistake can be cancelled with a reason, and its number is not used again.
- Purchases become a supplier statement for payment.
- Email needs your own mail server (SMTP) in **Settings > Sending**. DockNet can email the slip when a lorry leaves and a report every day. WhatsApp opens with the details written out, ready to send.

### Statements and balances

**Invoices > Balances** lists who owes you and whom you owe, grouped by how many days the amount is past due. Open a company for its statement, then send it, print it or save it as Excel.

### Accounting systems

Press **Export** on the **Invoices** page, choose the system and the period, and enter the account codes once. SQL Account and AutoCount get an Excel file, Xero and QuickBooks a CSV, and there is a plain Excel file for anything else. Each load is one line, and the lines add up to the invoice to the sen.

- The first time, compare the columns on the import screen and try one invoice. The QuickBooks invoice columns match Intuit's own sample. The others have not been checked against an official template.
- SQL Account: open the file in its [Excel import program](https://docs.sql.com.my/sqlacc/miscellaneous/acc-xls-mdb-import), one sheet at a time, and match the columns by dragging them. SQL Account charges for files of more than 100 rows.
- QuickBooks Online takes up to 100 invoices and 1,000 rows in one file, and no credit notes. DockNet warns you when a file is too big, and says how many notes to enter by hand. Turn on custom transaction numbers first, or it replaces your invoice numbers.

### WhatsApp by itself

DockNet can send the slip when a lorry leaves, each invoice when it is issued, and a statement on the 1st of the month. This uses the WhatsApp Cloud API from Meta, which charges for messages.

1. In Meta for Developers, add WhatsApp to a business app. Copy the **phone number ID** and a permanent **access token**.
2. Enter both in **Settings > Sending** and press **Test**.
3. Press **Message templates** and add the four texts in WhatsApp Manager. Meta must approve them before they can be sent.
4. Switch on what to send. It goes to the phone number saved for the company in **Lists**.

### Customer portal

Open a company in **Lists** and press **Create the link**. With that link the company sees its own loads, slips, orders, invoices and statement, and nothing about anyone else. There is no password, so send it only to that company. It can be replaced or turned off at any time.

Customers outside your network need an address that reaches this PC. Put DockNet behind an HTTPS reverse proxy or tunnel, then enter that address in **Settings > Connections**.

## MyInvois (LHDN e-Invoice)

1. In the MyInvois portal, register your ERP system to get a Client ID and Client Secret. The test portal (preprod) has separate ones.
2. Open **Settings > MyInvois**, choose **Test**, enter both, and fill in your company's tax details. Press **Test the connection**.
3. Fill in the tax details of each customer in **Lists > Companies**, or from the invoice itself. The TIN can be checked with LHDN.
4. Open an invoice and press **Send to MyInvois**, or switch on sending as soon as an invoice is issued.
5. When the test invoices are accepted, change to **Real** with the real Client ID and Secret.

- When LHDN accepts the invoice, its PDF gets the QR code and e-invoice ID. If not, DockNet shows the reason so you can fix it and send again.
- If the internet drops while sending, DockNet checks whether LHDN already has the invoice before it sends again.
- Voiding a valid invoice also cancels it at LHDN, which is only possible within 72 hours. After that, DockNet offers a credit note instead.
- **Adjust:** open the invoice and press **Adjust**, then choose the note. The invoice must be valid at LHDN before its notes are sent.
  - **Credit note:** lowers what is owed, for whole loads or an amount. Credited loads can be invoiced again if you choose.
  - **Debit note:** adds an extra charge, with its own due date and payment.
  - **Refund note:** confirms that you returned money. The invoice must be marked as paid first. DockNet does not move the money.
- **Self-billed:** suppliers normally issue their own e-invoice. For a supplier who is not in business, or is overseas, switch on self-billed in the company's tax details, then send the supplier statement.
- **Combined (consolidated):** for buyers who did not ask for an e-invoice, **Invoices > Combined** puts the month's invoices and cash tickets into one e-invoice. LHDN wants it within 7 days after the month ends. A sale above RM10,000 needs its own e-invoice, unless your business is still in LHDN's relaxation period (**Settings > MyInvois**).
- These follow LHDN's [e-Invoice Specific Guideline](https://www.hasil.gov.my/wp-content/uploads/irbm-e-invoice-specific-guideline.pdf), version 4.7. Only documents in RM are sent.
- DockNet uses e-invoice version 1.0, which needs no digital certificate. LHDN plans to retire that version at a date it has not announced.
- Check the tax type, MSIC and classification code with your accountant.

## Users and roles

Add users in **Settings > Users**.

| Role | Can do |
|---|---|
| Admin | Everything, including settings and users |
| Supervisor | Weighing, manual weights, corrections, lists and orders |
| Operator | Weighing, queue and yard |
| Accounts | Prices, invoices, payments, exports, lists and orders. No weighing |
| Viewer | Sees records and reports, changes nothing |

## Corrections and activity

- **Correct details** on a ticket changes the plate, purpose, company, product, DO number and notes. Weights, times and driver can't be changed: void the ticket and weigh again.
- An operator can correct a ticket while the lorry is on site. A completed ticket needs an admin or supervisor, and a reason.
- The ticket is marked **Corrected** and keeps the old values. The slip shows who corrected it and when.
- **Settings > Activity** (admin) lists every weighing, correction, void, list change, settings change and login, with filters by date, type and person.

## How a weight is confirmed

- Broken or incomplete frames are rejected. The checksum is checked for formats that have one.
- A median of three readings removes a single jump caused by interference.
- The weight must stay within the tolerance for the whole stable time.
- The server takes the weight itself. The browser cannot send a weight, except a manual entry by an admin or supervisor, which is marked on the ticket.
- After saving, the vehicle must leave before the next weight can be recorded.

## Data

Database: `data/weighbridge.db`. Daily backup: `data/backup/` (last 30).

Set up a copy outside the PC in **Settings > Backup**: a Google Drive, OneDrive or network folder, S3 storage (Cloudflare R2, Backblaze B2, Wasabi, Amazon S3) or WebDAV (Nextcloud). With a backup password, the copy is encrypted. Without that password it can't be opened, so keep it somewhere safe. Several sites can share one backup place: each DockNet puts its own code in the file names. Switch on **Copy camera pictures too** to include the pictures. New ones are copied within a minute, and copies stay there when old pictures are deleted from the PC.

To restore, stop DockNet and run this in its folder:

```sh
npm run restore -- backup-file data/restored.db "backup password"
```

Then rename `data/weighbridge.db` to keep it, delete `weighbridge.db-wal` and `weighbridge.db-shm` if they are there, and rename `restored.db` to `weighbridge.db`. Start DockNet again. If the pictures were copied too, open **Settings > Backup** and press **Bring them back**.

Test: `npm test`

## License

[MIT](LICENSE). The Onest font keeps its own license, the [SIL Open Font License 1.1](public/onest-LICENSE.txt).
