idf_component_register(
    SRCS "main.c" "tft.c" "touch.c" "audio.c" "rgb_led.c"
    INCLUDE_DIRS "."
    EMBED_TXTFILES "web_page.html"
    EMBED_FILES "scenes.rgb565" "room.rgb565" "room.jpg" "walk.rgb565a" "intro.pcm" "listen.pcm"
    REQUIRES driver esp_driver_rmt esp_system esp_timer esp_http_server nvs_flash esp_wifi esp_netif esp_event
)
