local t = ...
local Tally = require("FngTally")

t.test("tally: summary text", function()
	local r = Tally.new("Converted")
	r:converted("a.RAF", true)
	r:converted("b.RAF", false)
	r:skip("c.mov", "video")
	local head, detail = r:message()
	t.eq(head, "Converted 2 photos, skipped 1.")
	t.check(string.find(detail, "b.RAF", 1, true) ~= nil, detail)
	t.check(string.find(detail, "c.mov: video", 1, true) ~= nil, detail)
	t.check(string.find(detail, "a.RAF", 1, true) == nil, detail)
end)

t.test("tally: one photo, canceled, long lists", function()
	local r = Tally.new("Removed the conversion from")
	r:converted("a", nil)
	r.canceled = true
	for i = 1, 20 do
		r:skip("p" .. i, "not converted by this plug-in")
	end
	local head, detail = r:message()
	t.eq(head, "Removed the conversion from 1 photo, skipped 20 (canceled).")
	t.check(string.find(detail, "and 8 more", 1, true) ~= nil, detail)
end)
