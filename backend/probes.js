const ping = require('ping');
const net = require('net');

function pingCheck(address) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    ping.sys.probe(address, (isAlive) => {
      const responseTime = isAlive ? Date.now() - startTime : null;
      resolve({ isOnline: isAlive, responseTime });
    }, { timeout: 5 });
  });
}

function tcpCheck(address, port, timeout = 5000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const socket = new net.Socket();
    
    socket.setTimeout(timeout);
    
    socket.on('connect', () => {
      const responseTime = Date.now() - startTime;
      socket.destroy();
      resolve({ isOnline: true, responseTime });
    });
    
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ isOnline: false, responseTime: null });
    });
    
    socket.on('error', () => {
      socket.destroy();
      resolve({ isOnline: false, responseTime: null });
    });
    
    socket.connect(port, address);
  });
}

async function checkDevice(device) {
  const startTime = Date.now();
  
  try {
    let result;
    
    if (device.type === 'tcp' && device.port) {
      result = await tcpCheck(device.address, device.port);
    } else {
      result = await pingCheck(device.address);
    }
    
    return {
      deviceId: device.id,
      isOnline: result.isOnline,
      responseTime: result.responseTime,
      checkTime: new Date().toISOString()
    };
  } catch (error) {
    return {
      deviceId: device.id,
      isOnline: false,
      responseTime: null,
      checkTime: new Date().toISOString(),
      error: error.message
    };
  }
}

module.exports = {
  pingCheck,
  tcpCheck,
  checkDevice
};
