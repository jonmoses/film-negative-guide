--[[ Develop settings the plugin writes. Pure Lua 5.1, no Lightroom calls.

Curves: the helper's flat x,y lists go to ToneCurvePV2012Red/Green/Blue as they are; the
master curve ToneCurvePV2012 stays linear. Newer Lightroom Classic versions keep the curves in
ExtendedToneCurvePV2012* as well and differ in which family they honor on apply, so both are
written with the same points, with EnableToneCurve on.

Crop: the helper measures Lightroom's JPEG rendering, which is upright as displayed. Lightroom
(Camera Raw) stores the crop in the photo's stored orientation, before its orientation tag is
applied, as two corners of the crop rectangle: CropLeft, CropTop is the rectangle's top-left
corner and CropRight, CropBottom its bottom-right corner, each as fractions of the unrotated
image, and CropAngle turns the rectangle about those corners. FngSettings.crop converts the
helper's rectangle (corners in displayed fractions, angle in degrees clockwise) to that form.
See lightroom/README.md, "Unverified", for what this rests on.
]]

local FngSettings = {}

-- +1: a frame turned clockwise in the image gives a positive CropAngle. If the first run in
-- Lightroom shows crops tilted the wrong way, this is the one value to change (to -1).
FngSettings.ANGLE_SIGN = 1

FngSettings.LINEAR = { 0, 0, 255, 255 }

local function linear()
	return { 0, 0, 255, 255 }
end

local CHANNELS = { "", "Red", "Green", "Blue" }

-- Sets the master and channel curves in both key families.
local function setCurves(s, master, red, green, blue)
	local curves = { master, red, green, blue }
	for i, suffix in ipairs(CHANNELS) do
		s["ToneCurvePV2012" .. suffix] = curves[i]
		local copy = {}
		for j = 1, #curves[i] do
			copy[j] = curves[i][j]
		end
		s["ExtendedToneCurvePV2012" .. suffix] = copy
	end
end

-- Settings that undo the conversion and remove the crop: applied before measuring, so the
-- helper sees the negative itself, and by Remove Conversion.
function FngSettings.neutral(withCrop)
	local s = { ToneCurveName2012 = "Linear" }
	setCurves(s, linear(), linear(), linear(), linear())
	if withCrop ~= false then
		s.HasCrop = false
		s.CropLeft = 0
		s.CropTop = 0
		s.CropRight = 1
		s.CropBottom = 1
		s.CropAngle = 0
	end
	return s
end

-- Checks one curve from the helper: an even number of whole numbers 0..255, at least two
-- points, x strictly increasing. Returns a copy or nil and a reason.
function FngSettings.checkCurve(c)
	if type(c) ~= "table" or #c < 4 or #c % 2 ~= 0 then
		return nil, "a curve is missing or has an odd length"
	end
	local out = {}
	local lastX = -1
	for i = 1, #c do
		local v = c[i]
		if type(v) ~= "number" or v < 0 or v > 255 or v ~= math.floor(v) then
			return nil, "a curve value is not a whole number 0..255"
		end
		if i % 2 == 1 then
			if v <= lastX then
				return nil, "curve inputs do not increase"
			end
			lastX = v
		end
		out[i] = v
	end
	return out
end

-- Checks the helper's whole result. Returns it or nil and a reason.
function FngSettings.checkResult(r)
	if type(r) ~= "table" then
		return nil, "the helper printed no result"
	end
	if r.version ~= 1 then
		return nil, "the helper's output version " .. tostring(r.version) .. " is not supported"
	end
	if type(r.curves) ~= "table" then
		return nil, "the helper printed no curves"
	end
	for _, k in ipairs({ "red", "green", "blue" }) do
		local _, why = FngSettings.checkCurve(r.curves[k])
		if why then
			return nil, k .. ": " .. why
		end
	end
	if r.crop ~= nil then
		local c = r.crop
		if type(c) ~= "table" or type(c.angle) ~= "number" or type(c.corners) ~= "table" or #c.corners ~= 4 then
			return nil, "the helper's crop is malformed"
		end
	end
	return r
end

-- Maps a point in displayed fractions (u, v) to stored fractions (x, y) for an EXIF
-- orientation 1..8 (how the stored image is turned for display).
local toStored = {
	[1] = function(u, v) return u, v end,
	[2] = function(u, v) return 1 - u, v end,
	[3] = function(u, v) return 1 - u, 1 - v end,
	[4] = function(u, v) return u, 1 - v end,
	[5] = function(u, v) return v, u end,
	[6] = function(u, v) return v, 1 - u end,
	[7] = function(u, v) return 1 - v, 1 - u end,
	[8] = function(u, v) return 1 - v, u end,
}

-- Lightroom's orientation codes (letters name the stored image's corners as they appear
-- clockwise from the displayed top-left; "AB" is upright) as EXIF orientation numbers.
FngSettings.ORIENTATION_CODES = {
	AB = 1, BA = 2, CD = 3, DC = 4, AD = 5, BC = 6, CB = 7, DA = 8,
}

-- EXIF orientation 1..8 from a number, numeric string or Lightroom code; 1 when unknown.
function FngSettings.exifOrientation(o)
	if type(o) == "number" and toStored[o] then
		return o
	end
	if type(o) == "string" then
		local n = tonumber(o)
		if n and toStored[n] then
			return n
		end
		local c = FngSettings.ORIENTATION_CODES[string.upper(o)]
		if c then
			return c
		end
	end
	return 1
end

local function round(v, places)
	local m = 10 ^ places
	return math.floor(v * m + 0.5) / m
end

-- Lightroom crop settings for the helper's crop on an image `w` x `h` pixels as displayed,
-- stored with EXIF orientation `orientation`.
function FngSettings.crop(c, w, h, orientation)
	local o = FngSettings.exifOrientation(orientation)
	local map = toStored[o]
	local swap = o >= 5
	local sw, sh = w, h
	if swap then
		sw, sh = h, w
	end
	-- Corners in stored pixels.
	local p = {}
	for i = 1, 4 do
		local x, y = map(c.corners[i][1], c.corners[i][2])
		p[i] = { x * sw, y * sh }
	end
	-- The rectangle's turn in stored pixels: mean direction of its first edge and of the
	-- opposite edge (both run the same way in a rectangle).
	local a = (math.atan2(p[2][2] - p[1][2], p[2][1] - p[1][1]) + math.atan2(p[3][2] - p[4][2], p[3][1] - p[4][1])) / 2
	-- Snap to the nearest quarter turn below 45 degrees: the stored rectangle's own top edge.
	local quarter = math.pi / 2
	local k = math.floor(a / quarter + 0.5)
	a = a - k * quarter
	-- Straighten about the image center; the corner with the smallest x + y is top-left.
	local cx, cy = sw / 2, sh / 2
	local ca, sa = math.cos(-a), math.sin(-a)
	local tl, br = nil, nil
	local tlKey, brKey = math.huge, -math.huge
	for i = 1, 4 do
		local dx, dy = p[i][1] - cx, p[i][2] - cy
		local rx, ry = dx * ca - dy * sa, dx * sa + dy * ca
		local key = rx + ry
		if key < tlKey then
			tlKey, tl = key, p[i]
		end
		if key > brKey then
			brKey, br = key, p[i]
		end
	end
	local clamp = function(v)
		if v < 0 then return 0 end
		if v > 1 then return 1 end
		return v
	end
	return {
		HasCrop = true,
		CropConstrainToWarp = 0,
		CropLeft = round(clamp(tl[1] / sw), 6),
		CropTop = round(clamp(tl[2] / sh), 6),
		CropRight = round(clamp(br[1] / sw), 6),
		CropBottom = round(clamp(br[2] / sh), 6),
		CropAngle = round(FngSettings.ANGLE_SIGN * math.deg(a), 4),
	}
end

local function isLinear(c)
	if c == nil then
		return true
	end
	if type(c) ~= "table" or #c ~= 4 then
		return false
	end
	return c[1] == 0 and c[2] == 0 and c[3] == 255 and c[4] == 255
end

local function isUncropped(d)
	if d.HasCrop == false then
		return true
	end
	local function near(v, want)
		return v == nil or math.abs(v - want) < 1e-6
	end
	return near(d.CropLeft, 0) and near(d.CropTop, 0) and near(d.CropRight, 1) and near(d.CropBottom, 1)
		and near(d.CropAngle, 0)
end

-- True when the photo's current develop settings (photo:getDevelopSettings()) already have
-- the neutral base: linear curves and no crop. Then measuring needs no extra history step.
function FngSettings.isNeutral(d)
	if type(d) ~= "table" then
		return false
	end
	for _, suffix in ipairs(CHANNELS) do
		if not isLinear(d["ToneCurvePV2012" .. suffix]) then
			return false
		end
	end
	return isUncropped(d)
end

-- Settings for Remove Conversion: linear curves, and the crop removed only when the plugin
-- set it.
function FngSettings.removal(pluginCropped)
	return FngSettings.neutral(pluginCropped == true)
end

-- The photo's own values (from photo:getDevelopSettings()) for every key the neutral base
-- changes, to put back if a conversion fails after the base was applied.
function FngSettings.restoreFrom(d)
	local out = {}
	local keys = FngSettings.neutral(true)
	keys.EnableToneCurve = true
	for k, _ in pairs(keys) do
		if d[k] ~= nil then
			out[k] = d[k]
		end
	end
	return out
end

-- All settings for a checked helper result. `noCrop` leaves the photo uncropped.
function FngSettings.conversion(r, w, h, orientation, noCrop)
	local s = FngSettings.neutral(true)
	s.ToneCurveName2012 = "Custom"
	s.EnableToneCurve = true
	setCurves(s, linear(), FngSettings.checkCurve(r.curves.red), FngSettings.checkCurve(r.curves.green),
		FngSettings.checkCurve(r.curves.blue))
	local cropped = false
	if r.crop ~= nil and not noCrop then
		for k, v in pairs(FngSettings.crop(r.crop, w, h, orientation)) do
			s[k] = v
		end
		cropped = true
	end
	return s, cropped
end

return FngSettings
