--[[ A small JSON reader (decode only), pure Lua 5.1, no Lightroom calls.

FngJson.decode(text) returns the value, or nil and a message. JSON null becomes nil
(so an object key whose value is null is absent from the table). Numbers become Lua
numbers; strings handle the standard escapes, \u escapes in the Basic Multilingual Plane
are written as UTF-8.
]]

local FngJson = {}

local function err(pos, what)
	return error({ fngJson = true, message = "JSON: " .. what .. " at character " .. tostring(pos) }, 0)
end

local function skip(s, i)
	local _, e = string.find(s, "^[ \t\r\n]*", i)
	return e + 1
end

local function utf8char(code)
	if code < 0x80 then
		return string.char(code)
	elseif code < 0x800 then
		return string.char(0xC0 + math.floor(code / 64), 0x80 + code % 64)
	end
	return string.char(0xE0 + math.floor(code / 4096), 0x80 + math.floor(code / 64) % 64, 0x80 + code % 64)
end

local escapes = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

local parseValue

local function parseString(s, i)
	-- s:sub(i, i) is the opening quote.
	local parts = {}
	local j = i + 1
	while true do
		local c = string.sub(s, j, j)
		if c == "" then
			err(j, "unterminated string")
		elseif c == '"' then
			return table.concat(parts), j + 1
		elseif c == "\\" then
			local e = string.sub(s, j + 1, j + 1)
			if e == "u" then
				local hex = string.sub(s, j + 2, j + 5)
				if not string.find(hex, "^%x%x%x%x$") then
					err(j, "bad \\u escape")
				end
				parts[#parts + 1] = utf8char(tonumber(hex, 16))
				j = j + 6
			elseif escapes[e] then
				parts[#parts + 1] = escapes[e]
				j = j + 2
			else
				err(j, "bad escape")
			end
		else
			local _, e = string.find(s, '^[^"\\]+', j)
			parts[#parts + 1] = string.sub(s, j, e)
			j = e + 1
		end
	end
end

local function parseNumber(s, i)
	local _, e = string.find(s, "^-?%d+%.?%d*[eE]?[-+]?%d*", i)
	if not e then
		err(i, "bad number")
	end
	local n = tonumber(string.sub(s, i, e))
	if not n then
		err(i, "bad number")
	end
	return n, e + 1
end

local function parseArray(s, i)
	local out = {}
	local n = 0
	i = skip(s, i + 1)
	if string.sub(s, i, i) == "]" then
		return out, i + 1
	end
	while true do
		local v
		v, i = parseValue(s, i)
		n = n + 1
		out[n] = v
		i = skip(s, i)
		local c = string.sub(s, i, i)
		if c == "]" then
			return out, i + 1
		elseif c ~= "," then
			err(i, "expected , or ]")
		end
		i = skip(s, i + 1)
	end
end

local function parseObject(s, i)
	local out = {}
	i = skip(s, i + 1)
	if string.sub(s, i, i) == "}" then
		return out, i + 1
	end
	while true do
		if string.sub(s, i, i) ~= '"' then
			err(i, "expected a key")
		end
		local k
		k, i = parseString(s, i)
		i = skip(s, i)
		if string.sub(s, i, i) ~= ":" then
			err(i, "expected :")
		end
		local v
		v, i = parseValue(s, skip(s, i + 1))
		out[k] = v
		i = skip(s, i)
		local c = string.sub(s, i, i)
		if c == "}" then
			return out, i + 1
		elseif c ~= "," then
			err(i, "expected , or }")
		end
		i = skip(s, i + 1)
	end
end

parseValue = function(s, i)
	i = skip(s, i)
	local c = string.sub(s, i, i)
	if c == "{" then
		return parseObject(s, i)
	elseif c == "[" then
		return parseArray(s, i)
	elseif c == '"' then
		return parseString(s, i)
	elseif c == "-" or string.find(c, "%d") then
		return parseNumber(s, i)
	elseif string.sub(s, i, i + 3) == "true" then
		return true, i + 4
	elseif string.sub(s, i, i + 4) == "false" then
		return false, i + 5
	elseif string.sub(s, i, i + 3) == "null" then
		return nil, i + 4
	end
	err(i, "unexpected " .. (c == "" and "end of text" or c))
end

function FngJson.decode(text)
	if type(text) ~= "string" then
		return nil, "JSON: no text"
	end
	local ok, value, nextPos = pcall(parseValue, text, 1)
	if not ok then
		if type(value) == "table" and value.fngJson then
			return nil, value.message
		end
		return nil, tostring(value)
	end
	if skip(text, nextPos) <= string.len(text) then
		return nil, "JSON: extra text at character " .. tostring(nextPos)
	end
	return value
end

return FngJson
