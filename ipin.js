#!/usr/bin/env node

const { spawnSync } = require("child_process");
const os = require("os");
const pkg = require("./package.json");

function main() {
  if (process.platform === "win32") {
    spawnSync("cmd", ["/c", "chcp", "65001"], { stdio: "ignore" });
  }

  const { command, options } = parseArgs(process.argv.slice(2));

  if (options.version) {
    console.log(`ipin v${pkg.version}`);
    process.exit(0);
  }

  if (options.help || !command) {
    printHelp();
    process.exit(options.help ? 0 : 1);
  }

  try {
    if ((command === "pin" || command === "dhcp") && !options.dryRun) {
      warnAboutPrivileges();
    }

    switch (command) {
      case "status": {
        const config = getCurrentConfig(options);
        printResult(config, options.json);
        break;
      }
      case "list": {
        const items = listInterfaces();
        printResult(items, options.json);
        break;
      }
      case "pin": {
        const config = getCurrentConfig(options);
        const dns = parseDnsOverride(options.dns) ?? config.dns;
        const steps = buildPinSteps(config, dns);
        executeSteps(steps, options.dryRun);
        if (!options.dryRun) {
          console.log(`Pinned ${config.interfaceName} to ${config.address}/${config.prefixLength}.`);
        }
        break;
      }
      case "dhcp": {
        const config = getCurrentConfig(options);
        const steps = buildDhcpSteps(config);
        executeSteps(steps, options.dryRun);
        if (!options.dryRun) {
          console.log(`Restored DHCP on ${config.interfaceName}.`);
        }
        break;
      }
      default:
        throw new Error(`Unsupported command: ${command}`);
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    help: false,
    json: false,
    version: false,
    dns: null,
    interface: null
  };

  let command = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (!command && !arg.startsWith("-")) {
      command = arg;
      continue;
    }

    switch (arg) {
      case "-h":
      case "--help":
        options.help = true;
        break;
      case "-v":
      case "--version":
        options.version = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--json":
        options.json = true;
        break;
      case "-i":
      case "--interface":
        i += 1;
        if (!argv[i]) {
          throw new Error("Missing value for --interface");
        }
        options.interface = argv[i];
        break;
      case "--dns":
        i += 1;
        if (!argv[i]) {
          throw new Error("Missing value for --dns");
        }
        options.dns = argv[i];
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { command, options };
}

function printHelp() {
  console.log(`ipin - pin the current IPv4 config as static

Usage:
  ipin status [--interface <name>] [--json]
  ipin list [--json]
  ipin pin [--interface <name>] [--dns <dns1,dns2>] [--dry-run]
  ipin dhcp [--interface <name>] [--dry-run]

Options:
  -v, --version   Show version

Notes:
  - Run pin/dhcp with Administrator privileges on Windows.
  - Run pin/dhcp with sudo on macOS and Linux.
  - Linux persistent mode currently targets NetworkManager (nmcli).
`);
}

function warnAboutPrivileges() {
  if (process.platform === "win32") {
    console.log("Tip: run this command in an elevated PowerShell or CMD window.");
    return;
  }

  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    console.log("Tip: run this command with sudo if the network manager rejects the change.");
  }
}

function printResult(value, asJson) {
  if (asJson) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      console.log("No interfaces found.");
      return;
    }
    value.forEach((item) => {
      console.log(formatConfig(item));
      console.log("");
    });
    return;
  }

  console.log(formatConfig(value));
}

function formatConfig(config) {
  const lines = [];
  lines.push(`Platform: ${config.platform}`);
  lines.push(`Interface: ${config.interfaceName}`);
  if (config.serviceName && config.serviceName !== config.interfaceName) {
    lines.push(`Service: ${config.serviceName}`);
  }
  if (config.connectionName && config.connectionName !== config.interfaceName) {
    lines.push(`Connection: ${config.connectionName}`);
  }
  if (config.address) {
    lines.push(`IPv4: ${config.address}/${config.prefixLength} (${config.mask})`);
  }
  if (config.gateway) {
    lines.push(`Gateway: ${config.gateway}`);
  }
  lines.push(`DNS: ${(config.dns && config.dns.length > 0) ? config.dns.join(", ") : "(auto or unknown)"}`);
  return lines.join(os.EOL);
}

function parseDnsOverride(raw) {
  if (!raw) {
    return null;
  }
  const items = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) {
    return [];
  }
  return items;
}

function buildPinSteps(config, dns) {
  switch (process.platform) {
    case "win32":
      return buildWindowsPinSteps(config, dns);
    case "darwin":
      return buildMacPinSteps(config, dns);
    case "linux":
      return buildLinuxPinSteps(config, dns);
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

function buildDhcpSteps(config) {
  switch (process.platform) {
    case "win32":
      return buildWindowsDhcpSteps(config);
    case "darwin":
      return buildMacDhcpSteps(config);
    case "linux":
      return buildLinuxDhcpSteps(config);
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

function executeSteps(steps, dryRun) {
  if (dryRun) {
    steps.forEach((step) => {
      console.log(shellPreview(step));
    });
    return;
  }

  steps.forEach((step) => {
    const result = spawnSync(step.command, step.args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });

    if (result.status !== 0) {
      const stderr = (result.stderr || "").trim();
      const stdout = (result.stdout || "").trim();
      const message = stderr || stdout || `Command failed: ${shellPreview(step)}`;
      throw new Error(message);
    }
  });
}

function shellPreview(step) {
  return [step.command, ...step.args].map(shellQuote).join(" ");
}

function shellQuote(value) {
  if (/^[A-Za-z0-9_./:\\-]+$/.test(value)) {
    return value;
  }
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });

  if (result.error) {
    throw result.error;
  }

  const stdout = (result.stdout || "").trim();
  const stderr = (result.stderr || "").trim();

  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(stderr || stdout || `Command failed: ${command}`);
  }

  return {
    status: result.status,
    stdout,
    stderr
  };
}

function hasCommand(command) {
  const checker = process.platform === "win32" ? "where.exe" : "which";
  const result = run(checker, [command], { allowFailure: true });
  return result.status === 0;
}

function getCurrentConfig(options) {
  switch (process.platform) {
    case "win32":
      return getWindowsConfig(options.interface);
    case "darwin":
      return getMacConfig(options.interface);
    case "linux":
      return getLinuxConfig(options.interface);
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

function listInterfaces() {
  switch (process.platform) {
    case "win32":
      return listWindowsInterfaces();
    case "darwin":
      return listMacInterfaces();
    case "linux":
      return listLinuxInterfaces();
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

function parseJsonFromCommand(command, args) {
  const output = run(command, args).stdout.replace(/^\uFEFF/, "");
  return JSON.parse(output);
}

function prefixToMask(prefixLength) {
  const prefix = Number(prefixLength);
  if (Number.isNaN(prefix) || prefix < 0 || prefix > 32) {
    throw new Error(`Invalid prefix length: ${prefixLength}`);
  }

  let remaining = prefix;
  const octets = [];
  for (let i = 0; i < 4; i += 1) {
    const bits = Math.max(0, Math.min(8, remaining));
    const value = bits === 0 ? 0 : (0xff << (8 - bits)) & 0xff;
    octets.push(value);
    remaining -= bits;
  }

  return octets.join(".");
}

function hexMaskToPrefix(hexMask) {
  const normalized = hexMask.replace(/^0x/i, "").padStart(8, "0");
  const octets = normalized.match(/.{1,2}/g).map((chunk) => parseInt(chunk, 16));
  const bits = octets.map((octet) => octet.toString(2).padStart(8, "0")).join("");
  return bits.replace(/0+$/, "").length;
}

function getWindowsConfig(requestedInterface) {
  try {
    return getWindowsConfigFromPowerShell(requestedInterface);
  } catch (_error) {
    return getWindowsConfigFromNetsh(requestedInterface);
  }
}

function getWindowsConfigFromPowerShell(requestedInterface) {
  const requestLiteral = requestedInterface ? requestedInterface.replace(/'/g, "''") : "";
  const script = `
$alias = '${requestLiteral}'
if (-not $alias) {
  $alias = (
    Get-NetIPConfiguration |
    Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } |
    Select-Object -First 1 -ExpandProperty InterfaceAlias
  )
}
if (-not $alias) { throw 'No active IPv4 interface found.' }
$cfg = Get-NetIPConfiguration -InterfaceAlias $alias
$addr = $cfg.IPv4Address | Select-Object -First 1
if (-not $addr) { throw "No IPv4 address found for $alias" }
[PSCustomObject]@{
  platform = 'Windows'
  interfaceName = $alias
  address = $addr.IPAddress
  prefixLength = [int]$addr.PrefixLength
  gateway = ($cfg.IPv4DefaultGateway | Select-Object -First 1 -ExpandProperty NextHop)
  dns = @($cfg.DnsServer.ServerAddresses | Where-Object { $_ -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' })
} | ConvertTo-Json -Compress
`;

  const config = parseJsonFromCommand("powershell.exe", ["-NoProfile", "-Command", script]);
  config.mask = prefixToMask(config.prefixLength);
  return config;
}

function listWindowsInterfaces() {
  try {
    return listWindowsInterfacesFromPowerShell();
  } catch (_error) {
    return listWindowsInterfacesFromNetsh();
  }
}

function listWindowsInterfacesFromPowerShell() {
  const script = `
Get-NetIPConfiguration |
Where-Object { $_.NetAdapter.Status -eq 'Up' } |
ForEach-Object {
  $addr = $_.IPv4Address | Select-Object -First 1
  if ($addr) {
    [PSCustomObject]@{
      platform = 'Windows'
      interfaceName = $_.InterfaceAlias
      address = $addr.IPAddress
      prefixLength = [int]$addr.PrefixLength
      gateway = ($_.IPv4DefaultGateway | Select-Object -First 1 -ExpandProperty NextHop)
      dns = @($_.DnsServer.ServerAddresses | Where-Object { $_ -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' })
    }
  }
} | ConvertTo-Json -Compress
`;

  const items = parseJsonFromCommand("powershell.exe", ["-NoProfile", "-Command", script]);
  const normalized = Array.isArray(items) ? items : (items ? [items] : []);
  return normalized.map((item) => ({
    ...item,
    mask: prefixToMask(item.prefixLength)
  }));
}

function getWindowsConfigFromNetsh(requestedInterface) {
  const items = listWindowsInterfacesFromNetsh();
  if (requestedInterface) {
    const match = items.find((item) => item.interfaceName === requestedInterface);
    if (!match) {
      throw new Error(`Unknown Windows interface: ${requestedInterface}`);
    }
    return match;
  }

  const defaultRoute = run("route", ["print", "-4"], { allowFailure: true }).stdout;
  const defaultMatch = defaultRoute.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)/m);

  if (defaultMatch) {
    const gateway = defaultMatch[1];
    const address = defaultMatch[2];
    const routeMetric = Number(defaultMatch[3]);
    const fromRoute = items.find((item) => item.address === address && item.gateway === gateway);
    if (fromRoute) {
      return fromRoute;
    }
    const nearest = items
      .filter((item) => item.gateway === gateway)
      .sort((left, right) => (left.interfaceMetric || Number.MAX_SAFE_INTEGER) - (right.interfaceMetric || Number.MAX_SAFE_INTEGER));
    if (nearest.length > 0) {
      return nearest[0];
    }
    const byMetric = items
      .filter((item) => item.gateway)
      .sort((left, right) => Math.abs((left.interfaceMetric || routeMetric) - routeMetric) - Math.abs((right.interfaceMetric || routeMetric) - routeMetric));
    if (byMetric.length > 0) {
      return byMetric[0];
    }
  }

  const firstUsable = items.find((item) => item.gateway && item.address !== "127.0.0.1");
  if (firstUsable) {
    return firstUsable;
  }

  if (items.length === 0) {
    throw new Error("No Windows IPv4 interface found.");
  }

  return items[0];
}

function listWindowsInterfacesFromNetsh() {
  const output = run("netsh", ["interface", "ipv4", "show", "config"]).stdout;
  const blocks = output.split(/\r?\n\r?\n/).filter((block) => block.includes('Configuration for interface "'));
  return blocks.map(parseWindowsNetshBlock).filter(Boolean);
}

function parseWindowsNetshBlock(block) {
  const interfaceName = matchValue(block, /^Configuration for interface "(.+)"$/m);
  if (!interfaceName) {
    return null;
  }

  const propertyMap = {};
  let currentKey = null;

  block.split(/\r?\n/).slice(1).forEach((line) => {
    const propertyMatch = line.match(/^\s+([^:]+):\s*(.*)$/);
    if (propertyMatch) {
      currentKey = propertyMatch[1].trim();
      propertyMap[currentKey] = [propertyMatch[2].trim()].filter(Boolean);
      return;
    }

    if (currentKey && /^\s+\d+\.\d+\.\d+\.\d+\s*$/.test(line)) {
      propertyMap[currentKey].push(line.trim());
      return;
    }

    currentKey = null;
  });

  const ipAddress = firstValue(propertyMap["IP Address"]);
  if (!ipAddress) {
    return null;
  }

  const subnetPrefixRaw = firstValue(propertyMap["Subnet Prefix"]) || "";
  const subnetMatch = subnetPrefixRaw.match(/\/(\d+)\s+\(mask\s+(\d+\.\d+\.\d+\.\d+)\)/);
  const prefixLength = subnetMatch ? Number(subnetMatch[1]) : null;
  const mask = subnetMatch ? subnetMatch[2] : null;

  const dns = [
    ...(propertyMap["DNS servers configured through DHCP"] || []),
    ...(propertyMap["Statically Configured DNS Servers"] || [])
  ].filter((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line) && line !== "0.0.0.0");

  const interfaceMetric = Number(firstValue(propertyMap["InterfaceMetric"]) || NaN);

  return {
    platform: "Windows",
    interfaceName,
    address: ipAddress,
    prefixLength,
    mask,
    gateway: firstValue(propertyMap["Default Gateway"]),
    dns,
    interfaceMetric: Number.isNaN(interfaceMetric) ? null : interfaceMetric
  };
}

function firstValue(values) {
  if (!values || values.length === 0) {
    return null;
  }
  const value = values[0];
  return value === "None" ? null : value;
}

function buildWindowsPinSteps(config, dns) {
  const steps = [
    {
      command: "netsh.exe",
      args: [
        "interface",
        "ip",
        "set",
        "address",
        `name=${config.interfaceName}`,
        "static",
        config.address,
        config.mask,
        config.gateway || "none",
        "1"
      ]
    }
  ];

  if (dns && dns.length > 0) {
    steps.push({
      command: "netsh.exe",
      args: [
        "interface",
        "ip",
        "set",
        "dns",
        `name=${config.interfaceName}`,
        "static",
        dns[0],
        "primary"
      ]
    });

    dns.slice(1).forEach((server, index) => {
      steps.push({
        command: "netsh.exe",
        args: [
          "interface",
          "ip",
          "add",
          "dns",
          `name=${config.interfaceName}`,
          server,
          `index=${index + 2}`
        ]
      });
    });
  }

  return steps;
}

function buildWindowsDhcpSteps(config) {
  return [
    {
      command: "netsh.exe",
      args: ["interface", "ip", "set", "address", `name=${config.interfaceName}`, "dhcp"]
    },
    {
      command: "netsh.exe",
      args: ["interface", "ip", "set", "dns", `name=${config.interfaceName}`, "dhcp"]
    }
  ];
}

function parseMacHardwarePorts() {
  const output = run("networksetup", ["-listallhardwareports"]).stdout;
  const blocks = output.split(/\r?\n\r?\n/);
  return blocks.map((block) => {
    const hardwarePort = matchValue(block, /^Hardware Port:\s+(.+)$/m);
    const device = matchValue(block, /^Device:\s+(.+)$/m);
    if (!hardwarePort || !device) {
      return null;
    }
    return { hardwarePort, device };
  }).filter(Boolean);
}

function getMacConfig(requestedInterface) {
  const mappings = parseMacHardwarePorts();
  const routeOutput = run("route", ["-n", "get", "default"]).stdout;
  const defaultDevice = matchValue(routeOutput, /^\s*interface:\s+(.+)$/m);

  let mapping = null;
  if (requestedInterface) {
    mapping = mappings.find((item) => item.device === requestedInterface || item.hardwarePort === requestedInterface);
    if (!mapping) {
      throw new Error(`Unknown macOS interface or service: ${requestedInterface}`);
    }
  } else {
    mapping = mappings.find((item) => item.device === defaultDevice);
  }

  if (!mapping) {
    throw new Error("Could not determine the active macOS network service.");
  }

  const address = run("ipconfig", ["getifaddr", mapping.device]).stdout;
  const ifconfigOutput = run("ifconfig", [mapping.device]).stdout;
  const hexMask = matchValue(ifconfigOutput, /^\s+inet\s+\d+\.\d+\.\d+\.\d+\s+netmask\s+(0x[0-9a-fA-F]+)\b/m);
  const prefixLength = hexMaskToPrefix(hexMask);
  const gateway = matchValue(routeOutput, /^\s*gateway:\s+(.+)$/m);

  const dnsOutput = run("networksetup", ["-getdnsservers", mapping.hardwarePort], { allowFailure: true });
  const dns = dnsOutput.status === 0
    ? dnsOutput.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line))
    : [];

  return {
    platform: "macOS",
    interfaceName: mapping.device,
    serviceName: mapping.hardwarePort,
    address,
    prefixLength,
    mask: prefixToMask(prefixLength),
    gateway,
    dns
  };
}

function listMacInterfaces() {
  return parseMacHardwarePorts().map((mapping) => {
    try {
      return getMacConfig(mapping.device);
    } catch (_error) {
      return {
        platform: "macOS",
        interfaceName: mapping.device,
        serviceName: mapping.hardwarePort,
        dns: []
      };
    }
  });
}

function buildMacPinSteps(config, dns) {
  const steps = [
    {
      command: "networksetup",
      args: ["-setmanual", config.serviceName, config.address, config.mask, config.gateway]
    }
  ];

  if (dns && dns.length > 0) {
    steps.push({
      command: "networksetup",
      args: ["-setdnsservers", config.serviceName, ...dns]
    });
  }

  return steps;
}

function buildMacDhcpSteps(config) {
  return [
    {
      command: "networksetup",
      args: ["-setdhcp", config.serviceName]
    },
    {
      command: "networksetup",
      args: ["-setdnsservers", config.serviceName, "Empty"]
    }
  ];
}

function getLinuxConfig(requestedInterface) {
  if (!hasCommand("ip")) {
    throw new Error("This Linux system does not have the ip command.");
  }

  const defaultRoute = run("ip", ["route", "show", "default"], { allowFailure: true }).stdout;
  const defaultDevice = matchValue(defaultRoute, /\bdev\s+(\S+)/);
  const device = requestedInterface || defaultDevice;
  if (!device) {
    throw new Error("Could not determine the active Linux network interface.");
  }

  const addrOutput = run("ip", ["-4", "addr", "show", "dev", device]).stdout;
  const cidr = matchValue(addrOutput, /\binet\s+(\d+\.\d+\.\d+\.\d+\/\d+)/);
  if (!cidr) {
    throw new Error(`No IPv4 address found on interface ${device}`);
  }

  const [address, prefixLengthRaw] = cidr.split("/");
  const prefixLength = Number(prefixLengthRaw);
  const gatewayOutput = run("ip", ["route", "show", "default", "dev", device], { allowFailure: true }).stdout || defaultRoute;
  const gateway = matchValue(gatewayOutput, /\bvia\s+(\d+\.\d+\.\d+\.\d+)/);

  let connectionName = null;
  let dns = [];

  if (hasCommand("nmcli")) {
    const connectionResult = run("nmcli", ["-t", "-f", "GENERAL.CONNECTION", "device", "show", device], { allowFailure: true });
    const connectionLine = connectionResult.stdout.split(/\r?\n/).find((line) => line.startsWith("GENERAL.CONNECTION:"));
    connectionName = connectionLine ? connectionLine.split(":").slice(1).join(":").trim() : null;

    const dnsResult = run("nmcli", ["--get-values", "IP4.DNS", "device", "show", device], { allowFailure: true });
    dns = dnsResult.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line));
  } else {
    dns = readNameserversFromResolvConf();
  }

  return {
    platform: "Linux",
    interfaceName: device,
    connectionName,
    address,
    prefixLength,
    mask: prefixToMask(prefixLength),
    gateway,
    dns
  };
}

function readNameserversFromResolvConf() {
  const result = run("cat", ["/etc/resolv.conf"], { allowFailure: true });
  if (result.status !== 0) {
    return [];
  }
  return result.stdout.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("nameserver "))
    .map((line) => line.replace(/^nameserver\s+/, "").trim())
    .filter((line) => /^\d+\.\d+\.\d+\.\d+$/.test(line));
}

function listLinuxInterfaces() {
  const result = run("ip", ["-o", "-4", "addr", "show", "up"], { allowFailure: true });
  if (result.status !== 0 || !result.stdout) {
    return [];
  }

  const devices = Array.from(new Set(
    result.stdout.split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[1])
  ));

  return devices.map((device) => getLinuxConfig(device));
}

function ensureNmcliConnection(config) {
  if (!hasCommand("nmcli")) {
    throw new Error("Linux persistent pinning currently requires NetworkManager (nmcli).");
  }
  if (!config.connectionName || config.connectionName === "--") {
    throw new Error(`No active NetworkManager connection found for ${config.interfaceName}.`);
  }
}

function buildLinuxPinSteps(config, dns) {
  ensureNmcliConnection(config);
  const dnsValue = dns && dns.length > 0 ? dns.join(",") : "";
  const steps = [
    {
      command: "nmcli",
      args: [
        "connection",
        "modify",
        config.connectionName,
        "ipv4.method",
        "manual",
        "ipv4.addresses",
        `${config.address}/${config.prefixLength}`,
        "ipv4.gateway",
        config.gateway || "",
        "ipv4.dns",
        dnsValue
      ]
    },
    {
      command: "nmcli",
      args: ["connection", "up", config.connectionName]
    }
  ];
  return steps;
}

function buildLinuxDhcpSteps(config) {
  ensureNmcliConnection(config);
  return [
    {
      command: "nmcli",
      args: [
        "connection",
        "modify",
        config.connectionName,
        "ipv4.method",
        "auto",
        "ipv4.addresses",
        "",
        "ipv4.gateway",
        "",
        "ipv4.dns",
        ""
      ]
    },
    {
      command: "nmcli",
      args: ["connection", "up", config.connectionName]
    }
  ];
}

function matchValue(text, regex) {
  const match = text.match(regex);
  return match ? match[1].trim() : null;
}

main();
