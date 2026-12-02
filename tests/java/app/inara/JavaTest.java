package app.inara;

import java.io.File;
import java.nio.file.Files;

/** Plain-JVM tests for the Java side's pure parts (Store, Json, Updater's rules). Run by tests/java.cjs. */
public class JavaTest {
    static int n = 0;
    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); n++; }
    static final long DAY = 86400000L;

    public static void main(String[] a) throws Exception {
        // ---- Store: save/load, daily copies, pruning, restore names
        File dir = Files.createTempDirectory("inara").toFile();
        Store s = new Store(dir);
        long t0 = 1795000000000L; // a fixed day
        check(s.load().isEmpty(), "empty at first");
        check(s.save("", t0).length() > 0, "refuses empty");
        check(s.save("{\"v\":1}", t0).isEmpty(), "saves");
        check(s.load().equals("{\"v\":1}"), "loads what was saved");
        check(s.list().equals("[]"), "no copies on the first day");
        s.main().setLastModified(t0);
        check(s.save("{\"v\":2}", t0 + DAY).isEmpty(), "saves next day");
        String day0 = Store.day(t0);
        check(s.list().contains("state-" + day0 + ".json"), "yesterday kept: " + s.list());
        check(s.readCopy("state-" + day0 + ".json").equals("{\"v\":1}"), "the copy is yesterday's words");
        s.main().setLastModified(t0 + DAY);
        check(s.save("{\"v\":3}", t0 + DAY + 1000).isEmpty(), "second save same day");
        check(s.list().split("\"name\"").length - 1 == 1, "only one copy per day");
        check(s.readCopy("../state.json").isEmpty(), "only copy names are read");
        check(s.readCopy("state.json").isEmpty(), "not the main file through readCopy");
        String kept = s.keepCopy("before-restore", t0 + DAY);
        check(kept.endsWith("-before-restore.json") && s.readCopy(kept).equals("{\"v\":3}"), "copy before a restore: " + kept);
        check(s.list().contains("(before a restore)"), "labelled");
        s.save("{\"v\":\"A\"}", t0 + DAY + 2000);
        String kept2 = s.keepCopy("before-restore", t0 + DAY);
        check(!kept2.equals(kept) && s.readCopy(kept2).equals("{\"v\":\"A\"}") && s.readCopy(kept).equals("{\"v\":3}"), "a second restore keeps both copies: " + kept2);
        check(s.list().contains("(before a restore #2)"), "second copy labelled: " + s.list());
        // 20 days later: copies older than 14 days are gone
        s.main().setLastModified(t0 + DAY);
        check(s.save("{\"v\":4}", t0 + 20 * DAY).isEmpty(), "later save");
        check(!s.list().contains(day0), "old copies pruned: " + s.list());
        // a swap cut off half way: state.json missing, state.json.new complete
        check(s.main().delete(), "delete main");
        Files.write(new File(dir, "state.json.new").toPath(), "{\"v\":5}".getBytes("UTF-8"));
        check(s.load().equals("{\"v\":5}"), "recovers the finished temporary file");
        check(s.main().exists() && !new File(dir, "state.json.new").exists(), "and finishes the swap, so the next save can't lose it");
        check(Store.label("state-2026-12-02.json").equals("2 Dec 2026"), "label");
        // unicode survives
        check(s.save("{\"t\":\"Mahal kita — ñ 💖\"}", t0 + 20 * DAY).isEmpty() && s.load().contains("💖"), "unicode");

        // ---- Json
        check(Json.quote("a\"b\\c\nd ").equals("\"a\\\"b\\\\c\\nd\\u2028\""), "quote: " + Json.quote("a\"b\\c\nd "));
        check(Json.num("{\"code\": 10123, \"name\": \"0.1\"}", "code").equals("10123"), "num");
        check(Json.num("{}", "code").isEmpty(), "num missing");
        check("0.1.2026".equals(Json.str("{\"code\": 1, \"name\": \"0.1.2026\"}", "name")), "str");

        // ---- Updater rules
        check(Updater.shouldDownload(5, 4, 0, 0), "newer");
        check(!Updater.shouldDownload(4, 4, 0, 0), "same");
        check(!Updater.shouldDownload(5, 4, 5, 0), "already downloaded");
        check(!Updater.shouldDownload(5, 4, 0, 3), "failed 3 times");
        long[] c = Updater.parseCode("{\"code\": 10500000, \"name\": \"x\", \"size\": 5}");
        check(c != null && c[0] == 10500000L, "parse version.json");
        check(Updater.parseCode("<html>404</html>") == null, "not a version file");
        System.out.println("java: " + n + " checks passed");
    }
}
