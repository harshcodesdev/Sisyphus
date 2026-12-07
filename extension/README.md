# Sisyphus for Chrome

Save jobs while browsing and fill application forms with the same Sisyphus account you use on the web.

## Install for development

1. Open `chrome://extensions`, enable **Developer mode**, then select **Load unpacked** and choose this `extension` folder.
2. Copy the extension ID shown in Chrome. Set `EXTENSION_IDS` on the Sisyphus backend to this ID. Separate multiple approved IDs with commas. Restart the local server or deploy the backend change.
3. The extension defaults to the Railway Sisyphus service. To develop locally, open **Details → Extension options**, choose **Local development**, and run the app at `http://localhost:4300`.
4. Open a job page, click the Sisyphus toolbar icon, then connect your Google account. The connection page uses your existing website session if available. OAuth continues through the existing website callback, with no extra Google client secret or redirect URI.

If the authorization window says it could not load, open `/extension/authorize` on the selected server in a normal tab. If you land on the regular Sisyphus login page, the backend is still running a version without the extension routes. If the extension reports that its ID is disabled, check that `EXTENSION_IDS` contains the ID shown on your browser's extension details page.

## Apply and track

- **Save to Sisyphus** adds the posting to your Jobs tracker.
- **Autofill** can open an unambiguous same-site application, insert saved profile details, use the configured OpenRouter model for harder mappings and written questions, and attach the latest saved résumé or a generated cover-letter PDF. Upload résumé PDFs under **Profile** in Sisyphus.
- The extension can advance a recognized, numbered multi-step form when its required fields are filled and it has a dedicated Next button. On other forms, use the site’s Next button and Sisyphus will scan the next step. Hiding the panel keeps the run active. After a cross-origin redirect, click the toolbar icon and **Autofill** on the application site to continue the previous job.
- Review the filled form and submit on the job site. Sisyphus updates the tracker to **Applied** when it recognizes the confirmation. If it cannot confirm the submission, update the card in the Jobs tracker.

The extension supports native text inputs, text areas, single-select menus, radio groups, compatible PDF upload fields, and accessible custom dropdowns with a linked listbox and an exact option match. Other custom widgets, cross-origin frames, CAPTCHAs, or uploads requiring a trusted browser picker may need manual entry. Existing answers are kept. Sensitive questions, signatures and consent are left for you. Keep the tab open while working.

Application field labels, options and a short job description are sent to Sisyphus for mapping. Drafted answers use your saved profile context. A résumé file is retrieved when Autofill finds a compatible résumé field. The extension runs on pages you activate and keeps its scoped token in Chrome session storage. You submit the application.
