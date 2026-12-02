package app.inara;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Her stories on the phone: one file (state.json) in the app's private storage, written safely (to a temporary file
 * first, then swapped in, so a crash or a full phone mid-write never leaves half a file). Once a day the previous
 * version is kept as backups/state-YYYY-MM-DD.json (the last 14 days), and before a restore as
 * state-YYYY-MM-DD-before-restore.json. No Android calls here, so it is tested on a plain JVM (tests/java).
 */
final class Store {
    static final int KEEP_DAYS = 14;
    static final Pattern NAME = Pattern.compile("^state-\\d{4}-\\d{2}-\\d{2}(-[a-z-]{1,30}(-\\d{1,3})?)?\\.json$");
    private final File dir;

    Store(File dir) { this.dir = dir; }

    File main() { return new File(dir, "state.json"); }
    File backups() { return new File(dir, "backups"); }

    static String day(long now) { SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US); return f.format(new Date(now)); }

    synchronized String load() throws IOException {
        File f = main();
        if (!f.exists()) {
            // a save cut off between writing state.json.new and swapping it in: that file is complete, so finish the swap
            File n = new File(dir, "state.json.new");
            if (n.exists() && n.length() > 0) {
                if (n.renameTo(f)) return read(f);
                return read(n);
            }
            return "";
        }
        return read(f);
    }

    /** Saves the whole state. Returns "" or a short reason it failed (shown to her). */
    synchronized String save(String text, long now) {
        if (text == null || text.isEmpty()) return "nothing to save";
        try {
            if (!dir.exists() && !dir.mkdirs()) return "no storage";
            File f = main(), tmp = new File(dir, "state.json.new");
            byte[] b = text.getBytes(StandardCharsets.UTF_8);
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(b); o.getFD().sync(); }
            if (f.exists()) dailyCopy(f, now);
            // rename replaces state.json in one step (the old file stays whole until then)
            if (!tmp.renameTo(f)) return "couldn't finish saving";
            return "";
        } catch (IOException e) {
            String m = e.getMessage();
            return m == null ? "storage error" : (m.toLowerCase(Locale.ROOT).contains("space") ? "the phone is full" : m);
        }
    }

    /** The first save of a new day keeps the file as it was at the end of the day it was last written (named for that
     *  day), so each earlier day can be brought back; copies older than 14 days go. */
    private void dailyCopy(File f, long now) throws IOException {
        String today = day(now), from = day(f.lastModified() > 0 ? f.lastModified() : now);
        if (from.compareTo(today) < 0) {
            File bd = backups();
            if (!bd.exists() && !bd.mkdirs()) return;
            File copy = new File(bd, "state-" + from + ".json");
            if (!copy.exists()) copyFile(f, copy);
            prune(now);
        }
    }

    /** Keeps a copy now with a tag (e.g. before a restore). Returns its name, or "" if there was nothing to keep. */
    synchronized String keepCopy(String tag, long now) {
        try {
            File f = main();
            if (!f.exists()) return "";
            File bd = backups();
            if (!bd.exists() && !bd.mkdirs()) return "";
            String t = tag == null ? "copy" : tag.toLowerCase(Locale.ROOT).replaceAll("[^a-z-]", "");
            if (t.isEmpty()) t = "copy";
            if (t.length() > 30) t = t.substring(0, 30);
            // never replace an earlier copy with the same tag (two restores in a day keep both "before" copies)
            File c = new File(bd, "state-" + day(now) + "-" + t + ".json");
            for (int i = 2; c.exists() && i < 1000; i++) c = new File(bd, "state-" + day(now) + "-" + t + "-" + i + ".json");
            if (c.exists()) return "";
            copyFile(f, c);
            return c.getName();
        } catch (IOException e) { return ""; }
    }

    private void prune(long now) {
        File[] fs = backups().listFiles();
        if (fs == null) return;
        String oldest = day(now - KEEP_DAYS * 86400000L);
        for (File x : fs) {
            String n = x.getName();
            if (NAME.matcher(n).matches() && n.substring(6, 16).compareTo(oldest) < 0) x.delete();
        }
    }

    /** Copies newest first, as JSON for the page: [{"name","label","size"}]. */
    synchronized String list() {
        File[] fs = backups().listFiles();
        List<File> ok = new ArrayList<>();
        if (fs != null) for (File x : fs) if (NAME.matcher(x.getName()).matches()) ok.add(x);
        File[] arr = ok.toArray(new File[0]);
        Arrays.sort(arr, (a, b) -> b.getName().compareTo(a.getName()));
        StringBuilder s = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) s.append(',');
            s.append("{\"name\":").append(Json.quote(arr[i].getName())).append(",\"label\":").append(Json.quote(label(arr[i].getName())))
             .append(",\"size\":").append(arr[i].length()).append('}');
        }
        return s.append(']').toString();
    }

    static String label(String name) {
        String d = name.substring(6, 16);
        String[] mon = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
        int m = Integer.parseInt(d.substring(5, 7)), dd = Integer.parseInt(d.substring(8, 10));
        String l = dd + " " + mon[m - 1] + " " + d.substring(0, 4);
        java.util.regex.Matcher num = java.util.regex.Pattern.compile("-(\\d+)\\.json$").matcher(name);
        String nr = num.find() ? " #" + num.group(1) : "";
        if (name.contains("-before-restore")) l += " (before a restore" + nr + ")";
        else if (name.contains("-damaged")) l += " (couldn't be opened" + nr + ")";
        return l;
    }

    /** One copy's text, or "" (only names from list() are accepted). */
    synchronized String readCopy(String name) {
        if (name == null || !NAME.matcher(name).matches()) return "";
        try { File f = new File(backups(), name); return f.exists() ? read(f) : ""; } catch (IOException e) { return ""; }
    }

    static String read(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) { return readAll(in); }
    }
    static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[65536]; int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }
    private static void copyFile(File a, File b) throws IOException {
        try (InputStream in = new FileInputStream(a); FileOutputStream o = new FileOutputStream(b)) {
            byte[] buf = new byte[65536]; int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            o.getFD().sync();
        }
        b.setLastModified(a.lastModified());
    }
}
