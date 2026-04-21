# ipin

一个尽量轻量的跨平台命令行工具，用来把“当前已经联网拿到的 IPv4 配置”固定成静态地址，避免电脑重启或重新连上局域网后 IP 变化。

目前支持：

- Windows：基于 `netsh`
- macOS：基于 `networksetup`
- Linux：基于 `NetworkManager / nmcli`

## 适合的使用场景

你已经连上局域网，当前地址是正常可用的，比如：

- `192.168.1.23`
- 网关是 `192.168.1.1`
- DNS 也已经正常

这时你只想执行一个命令，把“当前配置”固化下来，后续重启后尽量继续使用这组地址。

## 不适合的场景

- 你的路由器 DHCP 池可能把同一个地址重新发给别人
- 你不知道当前地址是否安全可长期占用
- Linux 不是 `NetworkManager` 管理网络

这类情况下，更稳的办法通常是：

1. 在路由器上做 DHCP 保留
2. 或者明确选一个不冲突、且不在 DHCP 池中的静态地址

## 运行要求

- 安装 Node.js 18+
- Windows 执行 `pin` / `dhcp` 时建议用“管理员权限”终端
- macOS / Linux 执行 `pin` / `dhcp` 时建议加 `sudo`

## 安装与便捷执行

### 方式一：npm 全局安装（推荐）

```bash
npm install -g .
```

安装后可直接使用 `ipin` 命令：

```bash
ipin status
ipin pin
```

### 方式二：本地链接开发

```bash
npm link
```

### 方式三：直接运行（不安装）

```bash
node ipin.js status
```

Windows 下也可直接双击或命令行运行：

```cmd
ipin.cmd status
```

## 用法

```bash
ipin status
ipin list
ipin pin
ipin dhcp
```

指定网卡：

```bash
ipin status --interface "Wi-Fi"
ipin pin --interface "Wi-Fi"
```

只看将要执行的系统命令，不真正修改：

```bash
ipin pin --dry-run
ipin dhcp --dry-run
```

覆盖 DNS：

```bash
ipin pin --dns 223.5.5.5,1.1.1.1
```

输出 JSON：

```bash
ipin status --json
ipin list --json
```

## 命令说明

### `status`

读取当前活动网卡的 IPv4、子网掩码、网关和 DNS。

### `list`

列出当前系统可识别的网卡及其 IPv4 信息。

### `pin`

把当前活动网卡的 IPv4 改成静态配置：

- IP：当前 IP
- 子网掩码：当前掩码
- 网关：当前网关
- DNS：当前 DNS，或者你通过 `--dns` 指定的 DNS

### `dhcp`

把网卡恢复为自动获取 IP。

## 各平台实现方式

### Windows

使用：

- `Get-NetIPConfiguration` 读取当前配置
- `netsh interface ip set address` 固定 IP
- `netsh interface ip set dns` 恢复或设置 DNS

### macOS

使用：

- `route -n get default` 找默认网卡
- `networksetup -setmanual` 固定 IP
- `networksetup -setdhcp` 恢复 DHCP

### Linux

为了让配置在重连和重启后也尽量保留，当前只对 `NetworkManager` 做持久化支持：

- `ip` 读取当前地址
- `nmcli connection modify` 写入静态 IPv4
- `nmcli connection up` 重新激活连接

如果你的 Linux 使用的是：

- `netplan`
- `systemd-networkd`
- 纯手写 `/etc/network/interfaces`

那这个脚本目前不会替你改那套配置文件。

## 一个常见建议

如果你主要目的是“局域网设备地址稳定，方便 SSH、远程桌面、端口映射、NAS 挂载”，优先级通常是：

1. 路由器做 DHCP 保留
2. 本机脚本固定当前 IP
3. 手工改系统网络设置

原因是 DHCP 保留通常更不容易撞 IP，也更便于统一管理。
