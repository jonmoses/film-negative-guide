local t = ...
local H = require("FngHelper")

t.test("helper: paths per platform", function()
	t.eq(H.helperPath("/Users/a b/Plug-ins/FilmNegativeGuide.lrplugin", false),
		"/Users/a b/Plug-ins/FilmNegativeGuide.lrplugin/bin/mac/fng-lr")
	t.eq(H.helperPath("C:\\Users\\a b\\FilmNegativeGuide.lrplugin", true),
		"C:\\Users\\a b\\FilmNegativeGuide.lrplugin\\bin\\win\\fng-lr.exe")
	t.eq(H.helperPath("C:\\plugins\\", true), "C:\\plugins\\bin\\win\\fng-lr.exe")
	t.eq(H.join(false, "/tmp/", "x.jpg"), "/tmp/x.jpg")
end)

t.test("helper: quoting", function()
	t.eq(H.quote("/a b/c", false), "'/a b/c'")
	t.eq(H.quote("/it's/x", false), "'/it'\\''s/x'")
	t.eq(H.quote("C:\\a b\\c", true), '"C:\\a b\\c"')
end)

t.test("helper: mac command", function()
	local c = H.analyzeCommand("/p q/fng-lr", "/t/a.jpg", "/t/a.json", "/t/a.err", false, false)
	t.eq(c, "'/p q/fng-lr' analyze '/t/a.jpg' --json > '/t/a.json' 2> '/t/a.err'")
	local n = H.analyzeCommand("/p/fng-lr", "/t/a.jpg", "/t/a.json", "/t/a.err", true, false)
	t.check(string.find(n, "analyze '/t/a.jpg' --no-crop --json", 1, true) ~= nil, n)
end)

t.test("helper: windows command is wrapped for cmd /c", function()
	local c = H.analyzeCommand("C:\\P Q\\fng-lr.exe", "C:\\T\\a.jpg", "C:\\T\\a.json", "C:\\T\\a.err", true, true)
	t.eq(c, '""C:\\P Q\\fng-lr.exe" analyze "C:\\T\\a.jpg" --no-crop --json > "C:\\T\\a.json" 2> "C:\\T\\a.err""')
	t.eq(H.prepareCommand("C:\\x.exe", true), nil)
end)

t.test("helper: prepare command on mac", function()
	t.eq(H.prepareCommand("/a b/fng-lr", false),
		"chmod +x '/a b/fng-lr' 2>/dev/null; xattr -d com.apple.quarantine '/a b/fng-lr' 2>/dev/null; true")
end)

t.test("helper: temp files and error line", function()
	local f = H.tempFiles("C:\\Temp", true, "12-3")
	t.eq(f.jpeg, "C:\\Temp\\fng-lr-12-3.jpg")
	t.eq(f.out, "C:\\Temp\\fng-lr-12-3.json")
	t.eq(H.tempFiles("/tmp", false, 7).err, "/tmp/fng-lr-7.err")
	t.eq(H.errorLine("fng-lr: x.jpg: could not decode: bad\nmore", 1), "x.jpg: could not decode: bad")
	t.eq(H.errorLine("", 3), "the helper stopped with exit code 3")
	t.eq(H.errorLine(nil, 1), "the helper stopped with exit code 1")
end)
