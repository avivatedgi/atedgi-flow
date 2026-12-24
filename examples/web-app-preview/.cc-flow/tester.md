# Testing this app

## Sign-in

The identity provider only accepts the preview address and `http://localhost:3000`. Sign in at `/login`; the password field appears after the email is submitted. A session lasts 8 hours.

## Test data

Every preview starts with one organization, "QA Org", with an admin and a member. Resetting the preview deletes everything else.

## Looks like a bug, isn't

- **503 on every page**: the preview went to sleep. Wake it and rerun the case.
- **Emails never arrive**: previews don't send email. Read the message in the logs instead.
