# Sisyphus for Chrome

Save jobs while browsing and fill application forms with the same Sisyphus account you use on the web.

## Install for development

1. Open `chrome://extensions`, enable **Developer mode**, then select **Load unpacked** and choose this `extension` folder.
2. Copy the extension ID shown in Chrome. Set `EXTENSION_IDS` on the Sisyphus backend to this ID. Separate multiple approved IDs with commas. Restart the local server or deploy the backend change.
3. The extension defaults to the Railway Sisyphus service. To develop locally, open **Details → Extension options**, choose **Local development**, and run the app at `http://localhost:4300`.
4. Open a job page, click the Sisyphus toolbar icon, then connect your Google account. The connection page uses your existing website session if available. OAuth continues through the existing website callback, with no extra Google client secret or redirect URI.

If the authorization window says it could not load, open `/extension/authorize` on the selected server in a normal tab. If you land on the regular Sisyphus login page, the backend is still running a version without the extension routes. If the extension reports that its ID is disabled, check that `EXTENSION_IDS` contains the ID shown on your browser's extension details page.

## Apply and track

- **Save job** adds the current posting to the Jobs tracker. Edit the title, company or location first if the posting metadata is incomplete.
- If you want to autofill your phone or current location, save them under **Application contact details** in the panel. These are stored in your own Sisyphus workspace.
- Open the form and choose **Find fields**. Review the suggested answers. Check the résumé or cover letter you want to attach, then choose **Fill selected**. Upload résumé PDFs under **Profile** in Sisyphus. For cover-letter fields, the extension can draft editable copy and create a PDF.
- Use the site’s **Next** button and review the newly revealed fields. Processing stays in the tab when you hide the panel. The extension resumes across same-origin navigation while Chrome retains permission. After a cross-origin redirect, click the toolbar icon and choose **Continue** for the previous job.
- Submit on the job site. On supported confirmation screens, the tracker updates to **Applied**. If the site has no recognizable confirmation, use **Mark applied** after submitting. Existing Interview, Offer and Closed stages are preserved.

The extension supports native text inputs, text areas, single-select menus, radio groups, and compatible PDF upload fields. Sites with custom widgets, cross-origin frames, inaccessible fields, CAPTCHAs, or uploads requiring a trusted browser picker may need manual entry. Existing answers are kept. Sensitive questions, signatures and consent are left for you. Keep the tab open while working.

Application field labels, options and a short job description are sent to Sisyphus for mapping. Drafted answers use your saved profile context. Résumé files are retrieved only when you select them to fill. The extension runs only on pages you activate and keeps its scoped token in Chrome session storage. It does not submit any forms.
