package app.inara;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Google Drive backup through Android's own file picker (no Google sign-in, no keys): she creates inara-sync.json once
 * in a Drive folder; the app keeps lasting permission to that one file and rewrites it with everything (stories +
 * her Notes for autopilot). The autopilot reads the notes from it. Same approach as Wellness's Sync.java.
 */
final class Sync {
    static final String PREFS = "drive_sync";
    static final String DEFAULT_NAME = "inara-sync.json";
    static final int MAX_READ_BYTES = 32 * 1024 * 1024;
    /** How many backups are being written right now (an update must not restart the app in the middle of one). */
    static final java.util.concurrent.atomic.AtomicInteger writing = new java.util.concurrent.atomic.AtomicInteger();

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static Intent pickIntent() {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("application/json");
        i.putExtra(Intent.EXTRA_TITLE, DEFAULT_NAME);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        return i;
    }
    static Intent restoreIntent() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        return i;
    }

    static Uri savedUri(Context c) { String u = prefs(c).getString("uri", null); return u == null ? null : Uri.parse(u); }

    static String status(Context c) {
        SharedPreferences p = prefs(c);
        return "{\"picked\":" + (savedUri(c) != null) + ",\"name\":" + Json.quote(p.getString("name", "")) + ",\"error\":" + Json.quote(p.getString("error", ""))
            + ",\"last\":" + p.getLong("last", 0) + "}";
    }

    static String savePicked(Context c, Uri uri, int flags) {
        int rw = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            c.getContentResolver().takePersistableUriPermission(uri, (flags & rw) != 0 ? (flags & rw) : rw);
        } catch (SecurityException e) {
            String err = "Google Drive didn't allow lasting access to that file. Try again, choosing a folder in Google Drive.";
            prefs(c).edit().putString("error", err).apply();
            return err;
        }
        String old = prefs(c).getString("uri", null);
        if (old != null && !old.equals(uri.toString())) {
            try { c.getContentResolver().releasePersistableUriPermission(Uri.parse(old), rw); } catch (Exception ignored) { }
        }
        prefs(c).edit().putString("uri", uri.toString()).putString("name", displayName(c, uri, DEFAULT_NAME)).putString("error", "").apply();
        return "";
    }

    static void forget(Context c) {
        Uri u = savedUri(c);
        if (u != null) try { c.getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignored) { }
        prefs(c).edit().clear().apply();
    }

    static String displayName(Context c, Uri u, String fallback) {
        try (Cursor cur = c.getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cur != null && cur.moveToFirst()) { String n = cur.getString(0); if (n != null && !n.isEmpty()) return n; }
        } catch (Exception ignored) { }
        return fallback;
    }

    /** Plain words for what went wrong. */
    static String friendly(Throwable t, boolean writing) {
        if (t instanceof SecurityException) return "Google Drive no longer lets the app " + (writing ? "write" : "read") + " that file. Choose the file again in Settings.";
        if (t instanceof FileNotFoundException) return "The backup file wasn't found (moved or deleted?). Choose it again in Settings.";
        String m = t.getMessage() == null ? "" : t.getMessage().trim();
        if (m.length() > 160) m = m.substring(0, 160);
        return (writing ? "Couldn't write the backup" : "Couldn't read the file") + (m.isEmpty() ? "." : ": " + m);
    }

    static void write(Context c, String text) throws IOException {
        writing.incrementAndGet();
        try { writeNow(c, text); } finally { writing.decrementAndGet(); }
    }
    private static synchronized void writeNow(Context c, String text) throws IOException {
        Uri u = savedUri(c);
        if (u == null) throw new IOException("No Google Drive file chosen.");
        byte[] b = text.getBytes(StandardCharsets.UTF_8);
        try {
            ContentResolver cr = c.getContentResolver();
            OutputStream out = null;
            try { out = cr.openOutputStream(u, "wt"); } catch (IllegalArgumentException e) { out = null; }
            if (out != null) {
                try (OutputStream o = out) { o.write(b); o.flush(); }
            } else {
                // some providers refuse "wt": open read-write and cut the old contents off first
                ParcelFileDescriptor pfd = cr.openFileDescriptor(u, "rw");
                if (pfd == null) throw new IOException("Google Drive refused to write the file");
                try (ParcelFileDescriptor fd = pfd; FileOutputStream fos = new FileOutputStream(fd.getFileDescriptor())) {
                    fos.getChannel().truncate(0);
                    fos.write(b);
                    fos.flush();
                }
            }
            prefs(c).edit().putLong("last", System.currentTimeMillis()).putString("error", "").apply();
        } catch (Throwable t) {
            String msg = friendly(t, true);
            prefs(c).edit().putString("error", msg).apply();
            throw new IOException(msg, t);
        }
    }

    static String readUri(Context c, Uri u) throws IOException {
        try (InputStream in = c.getContentResolver().openInputStream(u)) {
            if (in == null) throw new FileNotFoundException();
            byte[] buf = new byte[65536]; int n, total = 0;
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            while ((n = in.read(buf)) > 0) { total += n; if (total > MAX_READ_BYTES) throw new IOException("the file is too big"); b.write(buf, 0, n); }
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException e) {
            throw new IOException(friendly(e, false), e);
        }
    }
}
