#include "UserData.h"

#include <iostream>

namespace {
    void Check(bool value, const char* message) {
        if (!value) throw std::runtime_error(message);
    }
    using Json = OSFUI::API::Json;
    bool Rejects(const Json& items) {
        try {
            CCC::UserData::Validate(items);
        } catch (const std::exception&) {
            return true;
        }
        return false;
    }
}

int main() {
    try {
        using namespace CCC::UserData;
        Check(ValidKey("ccc.ui-preferences.v1") && ValidKey("consoleCommandCenter.favorites"), "Real keys rejected.");
        for (const char* bad : {"", "other.key", "ccc.a/b", "ccc.a\\b", "ccc.a b", "CCC.upper", "ccc.a:b"})
            Check(!ValidKey(bad), "Unsafe key accepted.");
        Check(!ValidKey(std::string("ccc.") + std::string(80, 'a')), "Overlong key accepted.");

        Check(!Rejects({{"ccc.a", "x"}}), "Valid item rejected.");
        Check(Rejects(Json::array()), "Non-object accepted.");
        Check(Rejects({{"ccc.a", 5}}), "Non-text value accepted.");
        Check(Rejects({{"evil", "x"}}), "Foreign key accepted.");
        Check(Rejects({{"ccc.a", std::string(kMaxValueBytes + 1, 'x')}}), "Oversized value accepted.");
        Json many = Json::object();
        for (std::size_t i = 0; i <= kMaxKeys; ++i) many["ccc.k" + std::to_string(i)] = "x";
        Check(Rejects(many), "Too many keys accepted.");
        Json total = Json::object();
        for (int i = 0; i < 4; ++i) total["ccc.big" + std::to_string(i)] = std::string(kMaxValueBytes, 'x');
        Check(Rejects(total), "Oversized total accepted.");

        const auto directory = std::filesystem::temp_directory_path() / (L"ccc-userdata-test-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()));
        const auto file = directory / L"User Data.json";
        Check(LoadAt(file).at("source") == "none", "Missing file did not report none.");

        const Json first{{"ccc.a", "one"}, {"consoleCommandCenter.favorites", "[\"x\",\"\xE8\xAE\xBE\xE7\xBD\xAE\"]"}};
        Check(SaveAt(file, first).at("keys") == 2, "Save did not report its key count.");
        auto loaded = LoadAt(file);
        Check(loaded.at("source") == "file" && loaded.at("items") == first, "Round trip changed the data.");

        const Json second{{"ccc.a", "two"}};
        SaveAt(file, second);
        Check(LoadAt(file).at("items") == second, "Second save was not loaded.");
        Check(std::filesystem::exists(file.native() + L".bak"), "No backup was kept.");

        { std::ofstream damaged(file, std::ios::binary | std::ios::trunc); damaged << "{not json"; }
        loaded = LoadAt(file);
        Check(loaded.at("source") == "backup" && loaded.at("items") == first, "Damaged file did not fall back to the backup.");
        { std::ofstream wrong(file, std::ios::binary | std::ios::trunc); wrong << R"({"version":2,"items":{}})"; }
        Check(LoadAt(file).at("source") == "backup", "Unknown version was trusted.");
        { std::ofstream foreign(file, std::ios::binary | std::ios::trunc); foreign << R"({"version":1,"items":{"evil":"x"}})"; }
        Check(LoadAt(file).at("source") == "backup", "Foreign keys in a file were trusted.");

        bool rejected = false;
        try { SaveAt(file, {{"evil", "x"}}); } catch (...) { rejected = true; }
        Check(rejected, "Invalid save was accepted.");
        Check(!std::filesystem::exists(file.native() + L".tmp"), "Temporary file left behind.");

        std::error_code ignored;
        std::filesystem::remove_all(directory, ignored);
        std::cout << "User data tests passed: validation, atomic save, backup fallback and damaged-file handling.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
