// Ciphertext may occupy 1 MiB; reserve space for the JSON envelope.
const NOTIFICATION_BODY_LIMIT = 1048576 + 16384
module.exports = { NOTIFICATION_BODY_LIMIT }
