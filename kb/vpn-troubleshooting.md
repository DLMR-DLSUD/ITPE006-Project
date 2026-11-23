# VPN Connection Troubleshooting SOP
<!-- category: network -->

## Supported VPN client
The company uses the GlobalConnect VPN client version 6.x on Windows and macOS. Connect to the gateway vpn.example.internal using your network account and MFA.

## Cannot connect to the VPN
1. Confirm you have a working internet connection by opening any public website.
2. Restart the GlobalConnect client: right-click the tray icon, choose Exit, then open it again.
3. Check that the gateway address is exactly vpn.example.internal.
4. Make sure your password has not expired. An expired password causes "authentication failed" errors.
5. Approve the MFA push on your phone within 60 seconds.

## VPN connects but internal sites do not load
1. Disconnect and reconnect the VPN.
2. Flush the DNS cache: on Windows run ipconfig /flushdns in Command Prompt; on macOS run sudo dscacheutil -flushcache.
3. Disable any third-party VPN or proxy software, which conflicts with GlobalConnect.

## Slow VPN performance
Switch from Wi-Fi to a wired connection if possible, close large downloads or video streaming, and choose the nearest gateway region in the client settings.

## VPN error codes
Error 412 means your VPN client version is outdated: install the latest version from the Company Portal. Error 809 means a firewall is blocking the VPN connection: try another network such as a mobile hotspot. If none of these steps work, create a support ticket and include the error code and a screenshot.

## VPN on macOS
On macOS, allow the GlobalConnect system extension in System Settings > Privacy & Security after installation, then restart the Mac. If the client shows "network extension blocked", open Privacy & Security and choose Allow next to GlobalConnect. To flush DNS on macOS, run sudo dscacheutil -flushcache followed by sudo killall -HUP mDNSResponder.

## VPN on Windows
On Windows, run the GlobalConnect client as a standard user; it does not need administrator rights. If the client fails to start, open Services and make sure the GlobalConnect Service is running, then restart the laptop.
