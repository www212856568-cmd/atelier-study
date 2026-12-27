# Keep JavascriptInterface bridge methods intact
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
