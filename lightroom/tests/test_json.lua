local t = ...
local J = require("FngJson")

t.test("json: helper output", function()
	local v = assert(J.decode([[
{"version":1,"curves":{"red":[0,255,17,255,255,0],"green":[0,255,255,0],"blue":[0,255,255,0]},
 "crop":{"left":0.031,"top":0.022,"right":0.969,"bottom":0.978,"angle":-1.5e0,"confidence":0.94},
 "frame_status":"auto","size":[1024,683],"notes":[]}]]))
	t.eq(v.version, 1, "version")
	t.eq(#v.curves.red, 6, "red length")
	t.eq(v.curves.red[3], 17, "red[3]")
	t.near(v.crop.angle, -1.5, 1e-12, "angle")
	t.near(v.crop.left, 0.031, 1e-12, "left")
	t.eq(v.frame_status, "auto", "status")
	t.eq(#v.notes, 0, "notes")
	t.eq(v.size[2], 683, "height")
end)

t.test("json: null crop is absent", function()
	local v = assert(J.decode('{"crop":null,"frame_status":"needs_review","notes":["a \\"b\\" \\u00e9\\n"]}'))
	t.eq(v.crop, nil, "crop")
	t.eq(v.notes[1], 'a "b" \195\169\n', "escapes")
end)

t.test("json: literals, nesting, whitespace", function()
	local v = assert(J.decode(' [ true , false , { "a" : [ ] , "b" : { } } , -0.5 , 2E3 ] '))
	t.eq(v[1], true)
	t.eq(v[2], false)
	t.eq(#v[3].a, 0)
	t.eq(next(v[3].b), nil)
	t.eq(v[4], -0.5)
	t.eq(v[5], 2000)
end)

t.test("json: errors return nil and a message", function()
	for _, bad in ipairs({ "", "{", '{"a":}', "[1,2", '{"a":1} x', '"abc', "nul", '{"a" 1}', "[1 2]" }) do
		local v, e = J.decode(bad)
		t.eq(v, nil, "value for " .. bad)
		t.check(type(e) == "string" and string.find(e, "JSON") ~= nil, "message for " .. bad .. ": " .. tostring(e))
	end
	local v, e = J.decode(nil)
	t.eq(v, nil)
	t.check(e ~= nil)
end)
