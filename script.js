// 存储音频数据的数组
let audioList = [];

// DOM 元素引用
const fileInput = document.getElementById('audio-upload');
const audioListContainer = document.getElementById('audio-list');
const exportBtn = document.getElementById('export-btn');
const statusInfo = document.getElementById('status-info');

// 1. 处理文件上传
fileInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    statusInfo.textContent = "正在解析音频文件...";
    
    for (const file of files) {
        try {
            const audioData = await decodeFile(file);
            const id = Date.now() + Math.random().toString(36).substr(2, 9);
            
            audioList.push({
                id: id,
                file: file,
                name: file.name,
                duration: audioData.duration,
                buffer: audioData,
                cutTime: null // 默认不裁剪
            });
        } catch (err) {
            console.error("解码失败:", file.name, err);
            alert(`${file.name} 解码失败，请检查格式。`);
        }
    }
    
    renderList();
    updateExportButtonStatus();
    statusInfo.textContent = "添加成功";
    fileInput.value = ""; // 清空 input 允许重复上传同一文件
});

// 2. 解码音频文件为 AudioBuffer
async function decodeFile(file) {
    const arrayBuffer = await file.arrayBuffer();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return await audioCtx.decodeAudioData(arrayBuffer);
}

// 3. 渲染 UI 列表
function renderList() {
    if (audioList.length === 0) {
        audioListContainer.innerHTML = '<div class="empty-state">暂无音频，请点击上方按钮添加</div>';
        return;
    }

    audioListContainer.innerHTML = '';
    audioList.forEach((item, index) => {
        const itemEl = document.createElement('div');
        itemEl.className = 'audio-item';
        itemEl.innerHTML = `
            <span class="audio-name">${index + 1}. ${item.name} (${item.duration.toFixed(1)}s)</span>
            <div class="audio-controls">
                <div class="cut-input-group">
                    <span>保留前</span>
                    <input type="number" step="0.1" min="0" max="${item.duration}" 
                           placeholder="全部" data-id="${item.id}">
                    <span>秒</span>
                </div>
                <button class="delete-btn" onclick="removeItem('${item.id}')">移除</button>
            </div>
        `;
        
        // 监听输入框变化
        const input = itemEl.querySelector('input');
        input.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            item.cutTime = (!isNaN(val) && val > 0) ? Math.min(val, item.duration) : null;
        });

        audioListContainer.appendChild(itemEl);
    });
}

// 4. 移除音频项
function removeItem(id) {
    audioList = audioList.filter(item => item.id !== id);
    renderList();
    updateExportButtonStatus();
}

function updateExportButtonStatus() {
    exportBtn.disabled = audioList.length === 0;
}

// 5. 核心：拼接并生成音频
exportBtn.addEventListener('click', async () => {
    if (audioList.length === 0) return;

    exportBtn.disabled = true;
    statusInfo.textContent = "正在处理中，请稍候...";

    try {
        // 计算总时长和确定参数
        let totalDuration = 0;
        audioList.forEach(item => {
            totalDuration += item.cutTime || item.duration;
        });

        // 创建离线上下文 (采样率以第一个音频为准)
        const sampleRate = audioList[0].buffer.sampleRate;
        const numberOfChannels = 2; // 强制双声道导出
        const offlineCtx = new OfflineAudioContext(numberOfChannels, sampleRate * totalDuration, sampleRate);

        let currentTime = 0;

        // 将每个音频片段放入时间轴
        for (const item of audioList) {
            const source = offlineCtx.createBufferSource();
            source.buffer = item.buffer;
            source.connect(offlineCtx.destination);
            
            const durationToPlay = item.cutTime || item.duration;
            
            // 在指定时间点开始播放，并指定播放的时长
            source.start(currentTime, 0, durationToPlay);
            currentTime += durationToPlay;
        }

        // 渲染成新的 Buffer
        const renderedBuffer = await offlineCtx.startRendering();
        
        // 转换为 WAV 并下载
        const wavBlob = audioBufferToWav(renderedBuffer);
        downloadBlob(wavBlob, `combined_audio_${Date.now()}.wav`);

        statusInfo.textContent = "处理完成！已开始下载。";
    } catch (err) {
        console.error(err);
        statusInfo.textContent = "生成失败，请重试。";
    } finally {
        exportBtn.disabled = false;
    }
});

// 6. 辅助函数：AudioBuffer 转 WAV 格式
function audioBufferToWav(buffer) {
    const numOfChan = buffer.numberOfChannels;
    const length = buffer.length * numOfChan * 2 + 44;
    const bufferArray = new ArrayBuffer(length);
    const view = new DataView(bufferArray);
    const channels = [];
    let offset = 0;
    let pos = 0;

    // 写 WAV 文件头
    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8); // file length - 8
    setUint32(0x45564157); // "WAVE"
    setUint32(0x20746d66); // "fmt " chunk
    setUint32(16);         // length = 16
    setUint16(1);          // PCM (uncompressed)
    setUint16(numOfChan);
    setUint32(buffer.sampleRate);
    setUint32(buffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
    setUint16(numOfChan * 2); // block-align
    setUint16(16);         // 16-bit
    setUint32(0x61746164); // "data" chunk
    setUint32(length - pos - 4); // chunk length

    // 写采样数据
    for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));
    while (pos < buffer.length) {
        for (let i = 0; i < numOfChan; i++) {
            let sample = Math.max(-1, Math.min(1, channels[i][pos]));
            sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
            view.setInt16(offset, sample, true);
            offset += 2;
        }
        pos++;
    }

    return new Blob([bufferArray], { type: 'audio/wav' });

    function setUint16(data) { view.setUint16(offset, data, true); offset += 2; }
    function setUint32(data) { view.setUint32(offset, data, true); offset += 4; }
}

// 7. 辅助函数：触发下载
function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}