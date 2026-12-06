local t = ...
local S = require("FngSettings")

-- A helper crop: the rectangle l..r by tp..b turned `deg` clockwise about the center of a
-- w x h image, as the helper reports it (corners in fractions, TL TR BR BL).
local function helperCrop(l, tp, r, b, deg, w, h)
	local a = math.rad(deg)
	local cx, cy = (l + r) / 2 * w, (tp + b) / 2 * h
	local corners = {}
	for i, p in ipairs({ { l, tp }, { r, tp }, { r, b }, { l, b } }) do
		local dx, dy = p[1] * w - cx, p[2] * h - cy
		corners[i] = { (cx + dx * math.cos(a) - dy * math.sin(a)) / w, (cy + dx * math.sin(a) + dy * math.cos(a)) / h }
	end
	return { angle = deg, corners = corners, confidence = 0.9 }
end

local curve = { 0, 255, 76, 255, 77, 254, 204, 0, 255, 0 }
local function result(crop)
	return { version = 1, curves = { red = curve, green = curve, blue = curve }, crop = crop, frame_status = "auto" }
end

t.test("settings: upright crop", function()
	local c = S.crop(helperCrop(0.1, 0.2, 0.9, 0.7, 0, 1000, 600), 1000, 600, "AB")
	t.eq(c.HasCrop, true)
	t.near(c.CropLeft, 0.1, 1e-6, "left")
	t.near(c.CropTop, 0.2, 1e-6, "top")
	t.near(c.CropRight, 0.9, 1e-6, "right")
	t.near(c.CropBottom, 0.7, 1e-6, "bottom")
	t.near(c.CropAngle, 0, 1e-9, "angle")
end)

t.test("settings: turned crop keeps its corners", function()
	local h = helperCrop(0.1, 0.2, 0.9, 0.7, 2.5, 1000, 600)
	local c = S.crop(h, 1000, 600, nil)
	t.near(c.CropAngle, 2.5, 1e-3, "angle")
	t.near(c.CropLeft, h.corners[1][1], 1e-5, "TL x")
	t.near(c.CropTop, h.corners[1][2], 1e-5, "TL y")
	t.near(c.CropRight, h.corners[3][1], 1e-5, "BR x")
	t.near(c.CropBottom, h.corners[3][2], 1e-5, "BR y")
	local n = S.crop(helperCrop(0.1, 0.2, 0.9, 0.7, -3, 1000, 600), 1000, 600, 1)
	t.near(n.CropAngle, -3, 1e-3, "negative angle")
end)

t.test("settings: crop on a photo shown turned 90 degrees clockwise (BC)", function()
	-- Stored 900 x 600, displayed 600 x 900.
	local c = S.crop(helperCrop(0.1, 0.2, 0.9, 0.7, 0, 600, 900), 600, 900, "BC")
	t.near(c.CropLeft, 0.2, 1e-6, "left")
	t.near(c.CropTop, 0.1, 1e-6, "top")
	t.near(c.CropRight, 0.7, 1e-6, "right")
	t.near(c.CropBottom, 0.9, 1e-6, "bottom")
	t.near(c.CropAngle, 0, 1e-6, "angle")
	-- A turn keeps its sense under a rotation.
	local r = S.crop(helperCrop(0.1, 0.2, 0.9, 0.7, 2, 600, 900), 600, 900, "BC")
	t.near(r.CropAngle, 2, 1e-3, "turned")
end)

t.test("settings: other orientations", function()
	-- 180 degrees: the rectangle maps to the opposite side.
	local c = S.crop(helperCrop(0.1, 0.2, 0.6, 0.7, 0, 1000, 600), 1000, 600, "CD")
	t.near(c.CropLeft, 0.4, 1e-6, "CD left")
	t.near(c.CropTop, 0.3, 1e-6, "CD top")
	t.near(c.CropRight, 0.9, 1e-6, "CD right")
	t.near(c.CropBottom, 0.8, 1e-6, "CD bottom")
	-- 90 degrees counterclockwise (DA): x = 1 - v, y = u.
	local d = S.crop(helperCrop(0.1, 0.2, 0.6, 0.7, 0, 600, 1000), 600, 1000, "DA")
	t.near(d.CropLeft, 0.3, 1e-6, "DA left")
	t.near(d.CropTop, 0.1, 1e-6, "DA top")
	t.near(d.CropRight, 0.8, 1e-6, "DA right")
	t.near(d.CropBottom, 0.6, 1e-6, "DA bottom")
	-- A mirror turns the sense of the angle.
	local m = S.crop(helperCrop(0.1, 0.2, 0.9, 0.7, 2, 1000, 600), 1000, 600, "BA")
	t.near(m.CropAngle, -2, 1e-3, "mirrored")
	t.near(m.CropLeft, 0.1, 0.02, "mirrored left")
end)

t.test("settings: orientation codes", function()
	t.eq(S.exifOrientation("AB"), 1)
	t.eq(S.exifOrientation("bc"), 6)
	t.eq(S.exifOrientation("DA"), 8)
	t.eq(S.exifOrientation("CD"), 3)
	t.eq(S.exifOrientation(6), 6)
	t.eq(S.exifOrientation("6"), 6)
	t.eq(S.exifOrientation(nil), 1)
	t.eq(S.exifOrientation("XY"), 1)
end)

t.test("settings: conversion keys", function()
	local s, cropped = S.conversion(result(helperCrop(0.1, 0.1, 0.9, 0.9, 0, 800, 600)), 800, 600, "AB", false)
	t.eq(cropped, true)
	t.eq(s.ToneCurveName2012, "Custom")
	t.eq(s.EnableToneCurve, true)
	for _, k in ipairs({ "Red", "Green", "Blue" }) do
		t.eq(#s["ToneCurvePV2012" .. k], #curve, k)
		t.eq(s["ExtendedToneCurvePV2012" .. k][3], 76, k .. " extended")
		t.check(s["ExtendedToneCurvePV2012" .. k] ~= s["ToneCurvePV2012" .. k], "separate tables")
	end
	t.eq(table.concat(s.ToneCurvePV2012, ","), "0,0,255,255")
	t.eq(s.HasCrop, true)
	local n, ncrop = S.conversion(result(helperCrop(0.1, 0.1, 0.9, 0.9, 0, 800, 600)), 800, 600, "AB", true)
	t.eq(ncrop, false)
	t.eq(n.HasCrop, false)
	t.eq(n.CropRight, 1)
	local r, rcrop = S.conversion(result(nil), 800, 600, "AB", false)
	t.eq(rcrop, false)
	t.eq(r.HasCrop, false)
end)

t.test("settings: neutral, removal, restore", function()
	local n = S.neutral(true)
	t.eq(n.ToneCurveName2012, "Linear")
	t.eq(table.concat(n.ToneCurvePV2012Green, ","), "0,0,255,255")
	t.eq(n.HasCrop, false)
	t.eq(S.removal(false).HasCrop, nil)
	t.eq(S.removal(true).HasCrop, false)
	t.eq(S.isNeutral({ ToneCurvePV2012 = { 0, 0, 255, 255 }, HasCrop = false, CropRight = 0.5 }), true)
	t.eq(S.isNeutral({ CropLeft = 0, CropTop = 0, CropRight = 1, CropBottom = 1, CropAngle = 0 }), true)
	t.eq(S.isNeutral({ ToneCurvePV2012Red = curve }), false)
	t.eq(S.isNeutral({ ToneCurvePV2012 = { 0, 0, 64, 50, 255, 255 } }), false)
	t.eq(S.isNeutral({ HasCrop = true, CropLeft = 0.1, CropRight = 1, CropTop = 0, CropBottom = 1 }), false)
	t.eq(S.isNeutral(nil), false)
	local back = S.restoreFrom({ ToneCurvePV2012Red = curve, CropLeft = 0.2, HasCrop = true, Exposure2012 = 1 })
	t.eq(back.ToneCurvePV2012Red, curve)
	t.eq(back.CropLeft, 0.2)
	t.eq(back.HasCrop, true)
	t.eq(back.Exposure2012, nil)
end)

t.test("settings: helper result checks", function()
	t.check(S.checkResult(result(nil)) ~= nil, "good result")
	local bad = {
		{ version = 2, curves = result(nil).curves },
		{ version = 1 },
		{ version = 1, curves = { red = curve, green = curve } },
		{ version = 1, curves = { red = { 0, 255, 0, 0 }, green = curve, blue = curve } },
		{ version = 1, curves = { red = { 0, 255, 255 }, green = curve, blue = curve } },
		{ version = 1, curves = { red = { 0, 255.5, 255, 0 }, green = curve, blue = curve } },
		{ version = 1, curves = { red = { 0, 300, 255, 0 }, green = curve, blue = curve } },
		{ version = 1, curves = result(nil).curves, crop = { angle = 0 } },
		"text",
	}
	for i, r in ipairs(bad) do
		local v, why = S.checkResult(r)
		t.eq(v, nil, "bad " .. i)
		t.check(type(why) == "string", "reason " .. i)
	end
end)
