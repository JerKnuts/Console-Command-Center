#pragma once

// A file copy of the page's saved settings (favorites, recent commands,
// preferences). The page keeps its working copy in browser storage, which OSF
// UI can clear; this copy lets CCC restore it. Everything here is validated
// because the page's data crosses a process boundary.

#include "CommandBatches.h"

#include <Windows.h>

#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <string_view>

namespace CCC::UserData {
    constexpr std::size_t kMaxKeys = 64;
    constexpr std::size_t kMaxKeyLength = 80;
    constexpr std::size_t kMaxValueBytes = 200 * 1024;
    constexpr std::size_t kMaxTotalBytes = 512 * 1024;

    // Only CCC's own keys, in a filename-safe alphabet.
    inline bool ValidKey(std::string_view key) {
        if (key.empty() || key.size() > kMaxKeyLength) return false;
        if (!key.starts_with("ccc.") && !key.starts_with("consoleCommandCenter.")) return false;
        for (const unsigned char ch : key) {
            if (!(std::isalnum(ch) || ch == '.' || ch == '_' || ch == '-')) return false;
        }
        return true;
    }

    // Returns the items object, or throws a message fit to show a person.
    inline OSFUI::API::Json Validate(const OSFUI::API::Json& items) {
        if (!items.is_object()) throw std::runtime_error("User data must be an object of text values.");
        if (items.size() > kMaxKeys) throw std::runtime_error("Too many saved settings.");
        std::size_t total = 0;
        for (const auto& [key, value] : items.items()) {
            if (!ValidKey(key)) throw std::runtime_error("A saved setting has an unsupported name.");
            if (!value.is_string()) throw std::runtime_error("A saved setting is not text.");
            const auto size = value.get_ref<const std::string&>().size();
            if (size > kMaxValueBytes) throw std::runtime_error("A saved setting is too large.");
            total += size + key.size();
        }
        if (total > kMaxTotalBytes) throw std::runtime_error("Saved settings are too large.");
        return items;
    }

    inline std::filesystem::path File() {
        return CommandBatches::UserDirectory().parent_path() / L"User Data.json";
    }

    inline OSFUI::API::Json SaveAt(const std::filesystem::path& file, const OSFUI::API::Json& items) {
        const auto valid = Validate(items);
        const OSFUI::API::Json document{{"version", 1}, {"items", valid}};
        const auto text = document.dump();
        std::filesystem::create_directories(file.parent_path());
        const auto temporary = std::filesystem::path(file.native() + L".tmp");
        const auto backup = std::filesystem::path(file.native() + L".bak");
        {
            std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
            if (!output) throw std::runtime_error("Could not open the saved settings file.");
            output.write(text.data(), static_cast<std::streamsize>(text.size()));
            output.flush();
            if (!output) throw std::runtime_error("Could not write the saved settings file.");
        }
        // Keep the last good copy in case this one is damaged later.
        std::error_code ignored;
        if (std::filesystem::exists(file, ignored)) std::filesystem::copy_file(file, backup, std::filesystem::copy_options::overwrite_existing, ignored);
        if (!MoveFileExW(temporary.c_str(), file.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            std::filesystem::remove(temporary, ignored);
            throw std::runtime_error("Could not save the settings file.");
        }
        return OSFUI::API::Json{{"ok", true}, {"keys", valid.size()}};
    }

    // Reads one file; nullopt when it is missing, unreadable or not valid.
    inline std::optional<OSFUI::API::Json> ReadValid(const std::filesystem::path& file) {
        std::error_code error;
        const auto size = std::filesystem::file_size(file, error);
        if (error || size == 0 || size > kMaxTotalBytes * 2) return std::nullopt;
        std::ifstream input(file, std::ios::binary);
        std::string bytes((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
        try {
            const auto document = OSFUI::API::Json::parse(bytes);
            if (!document.is_object() || document.value("version", 0) != 1 || !document.contains("items")) return std::nullopt;
            return Validate(document.at("items"));
        } catch (...) {
            return std::nullopt;
        }
    }

    // A damaged main file falls back to the backup; neither present means nothing saved yet.
    inline OSFUI::API::Json LoadAt(const std::filesystem::path& file) {
        if (auto items = ReadValid(file)) return {{"ok", true}, {"items", *items}, {"source", "file"}};
        if (auto items = ReadValid(std::filesystem::path(file.native() + L".bak"))) return {{"ok", true}, {"items", *items}, {"source", "backup"}};
        return {{"ok", true}, {"items", OSFUI::API::Json::object()}, {"source", "none"}};
    }

    inline OSFUI::API::Json Save(const OSFUI::API::Json& items) { return SaveAt(File(), items); }
    inline OSFUI::API::Json Load() { return LoadAt(File()); }
}
