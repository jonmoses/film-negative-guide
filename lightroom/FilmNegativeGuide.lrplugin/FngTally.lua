--[[ Result bookkeeping for one run and the closing summary. Pure Lua 5.1. ]]

local FngTally = {}
FngTally.__index = FngTally

function FngTally.new(verb)
	return setmetatable({ verb = verb or "Converted", done = 0, noCrop = {}, skipped = {}, canceled = false, total = 0 }, FngTally)
end

function FngTally:converted(name, croppedOrNil)
	self.done = self.done + 1
	if croppedOrNil == false then
		self.noCrop[#self.noCrop + 1] = name
	end
end

function FngTally:skip(name, reason)
	self.skipped[#self.skipped + 1] = { name = name, reason = reason }
end

local function plural(n, one, many)
	return tostring(n) .. " " .. (n == 1 and one or many)
end

local MAX_LISTED = 12

local function list(lines, items, fmt)
	for i, item in ipairs(items) do
		if i > MAX_LISTED then
			lines[#lines + 1] = "  and " .. tostring(#items - MAX_LISTED) .. " more"
			break
		end
		lines[#lines + 1] = "  " .. fmt(item)
	end
end

-- The dialog's main line and its detail text.
function FngTally:message()
	local head = self.verb .. " " .. plural(self.done, "photo", "photos")
	if #self.skipped > 0 then
		head = head .. ", skipped " .. tostring(#self.skipped)
	end
	if self.canceled then
		head = head .. " (canceled)"
	end
	head = head .. "."
	local lines = {}
	if #self.noCrop > 0 then
		lines[#lines + 1] = "Converted without a crop (the frame was not found with confidence; crop by hand):"
		list(lines, self.noCrop, function(n)
			return n
		end)
	end
	if #self.skipped > 0 then
		lines[#lines + 1] = "Skipped:"
		list(lines, self.skipped, function(s)
			return s.name .. ": " .. s.reason
		end)
	end
	return head, table.concat(lines, "\n")
end

return FngTally
